import test from "node:test";
import assert from "node:assert/strict";

process.env.CLIENT_URL = "http://localhost:3000";

const { createEmailService, backoffMs } = await import("../services/emailService.js");
const { renderTemplate, templateNames } = await import("../services/emailTemplates/index.js");

// In-memory outbox with the same contract as the Mongo store.
const fakeStore = () => {
  const rows = [];
  let n = 0;
  return {
    rows,
    insert: async (doc) => {
      if (doc.dedupeKey && rows.some((r) => r.dedupeKey === doc.dedupeKey)) {
        throw Object.assign(new Error("dup"), { code: 11000 });
      }
      const row = { _id: ++n, attempts: 0, lastError: "", sendingAt: null, ...doc };
      rows.push(row);
      return row;
    },
    claim: async (id, now) => {
      const row = rows.find((r) => r._id === id && (r.status === "pending" || r.status === "failed"));
      if (!row) return null;
      row.status = "sending";
      row.sendingAt = now;
      return { ...row };
    },
    markSent: async (id, now) => Object.assign(rows.find((r) => r._id === id), { status: "sent", sentAt: now, payload: {}, sendingAt: null }),
    markFailed: async (id, fields) => Object.assign(rows.find((r) => r._id === id), fields, { sendingAt: null }),
    findDue: async (now, limit) =>
      rows.filter((r) => (r.status === "pending" || r.status === "failed") && r.nextAttemptAt <= now).slice(0, limit).map((r) => ({ _id: r._id })),
    resetStuck: async (olderThan, now) =>
      rows.filter((r) => r.status === "sending" && r.sendingAt <= olderThan).forEach((r) => Object.assign(r, { status: "failed", nextAttemptAt: now, sendingAt: null })),
  };
};

const quiet = { warn() {}, error() {}, log() {} };
const settle = () => new Promise((r) => setImmediate(r));

test("same dedupeKey twice: one row, one email", async () => {
  const store = fakeStore();
  const sent = [];
  const svc = createEmailService({ store, send: async (m) => sent.push(m), log: quiet });
  const a = await svc.queueEmail({ to: "a@x.com", template: "welcome", data: { name: "A" }, dedupeKey: "welcome:1" });
  const b = await svc.queueEmail({ to: "a@x.com", template: "welcome", data: { name: "A" }, dedupeKey: "welcome:1" });
  await settle();
  assert.ok(a);
  assert.equal(b, null);
  assert.equal(store.rows.length, 1);
  assert.equal(sent.length, 1);
  assert.equal(store.rows[0].status, "sent");
  assert.deepEqual(store.rows[0].payload, {}, "payload is cleared after a successful send");
});

test("queueEmail returns before the send finishes (never blocks the request)", async () => {
  const store = fakeStore();
  let release;
  const gate = new Promise((r) => (release = r));
  const svc = createEmailService({ store, send: () => gate, log: quiet });
  await svc.queueEmail({ to: "a@x.com", template: "welcome", data: { name: "A" } });
  assert.equal(store.rows[0].status, "sending", "still in flight while queueEmail already returned");
  release();
  await settle();
});

test("backoff: 2,4,8,16 minutes then capped at 60", () => {
  assert.deepEqual([1, 2, 3, 4].map((n) => backoffMs(n) / 60000), [2, 4, 8, 16]);
  assert.equal(backoffMs(6) / 60000, 60);
  assert.equal(backoffMs(20) / 60000, 60);
});

test("failed send is retried with backoff and dies after 5 attempts", async () => {
  const store = fakeStore();
  let clock = new Date("2026-11-20T10:00:00Z");
  const svc = createEmailService({ store, send: async () => { throw new Error("smtp down"); }, now: () => clock, log: quiet });
  await svc.queueEmail({ to: "a@x.com", template: "welcome", data: { name: "A" } });
  await settle();
  const row = store.rows[0];
  assert.equal(row.status, "failed");
  assert.equal(row.attempts, 1);
  assert.equal(row.lastError, "smtp down");
  assert.equal(row.nextAttemptAt.getTime() - clock.getTime(), 2 * 60_000);

  // not due yet: a tick does nothing
  assert.deepEqual(await svc.runRetryTick(), []);

  for (let attempt = 2; attempt <= 5; attempt++) {
    clock = new Date(row.nextAttemptAt.getTime() + 1000);
    assert.deepEqual(await svc.runRetryTick(), [attempt === 5 ? "dead" : "failed"]);
  }
  assert.equal(row.status, "dead");
  assert.equal(row.attempts, 5);
  clock = new Date(clock.getTime() + 24 * 3600_000);
  assert.deepEqual(await svc.runRetryTick(), [], "dead rows are never picked up again");
});

test("retry succeeds after an outage and marks the row sent", async () => {
  const store = fakeStore();
  let clock = new Date("2026-11-20T10:00:00Z");
  let up = false;
  const sent = [];
  const svc = createEmailService({
    store, now: () => clock, log: quiet,
    send: async (m) => { if (!up) throw new Error("down"); sent.push(m); },
  });
  await svc.queueEmail({ to: "a@x.com", template: "welcome", data: { name: "A" } });
  await settle();
  up = true;
  clock = new Date(clock.getTime() + 3 * 60_000);
  assert.deepEqual(await svc.runRetryTick(), ["sent"]);
  assert.equal(sent.length, 1);
});

test("claiming: two workers processing the same row send exactly once", async () => {
  const store = fakeStore();
  const sent = [];
  const svc = createEmailService({ store, send: async (m) => { await settle(); sent.push(m); }, log: quiet });
  const row = await store.insert({ to: "a@x.com", template: "welcome", payload: { name: "A" }, status: "pending", nextAttemptAt: new Date(0) });
  const [r1, r2] = await Promise.all([svc.processEmail(row._id), svc.processEmail(row._id)]);
  assert.deepEqual([r1, r2].sort(), ["sent", "skipped"]);
  assert.equal(sent.length, 1);
});

test("rows stuck in 'sending' for >5 min are recovered by the worker", async () => {
  const store = fakeStore();
  const clock = new Date("2026-11-20T10:00:00Z");
  const sent = [];
  const svc = createEmailService({ store, send: async (m) => sent.push(m), now: () => clock, log: quiet });
  store.rows.push({ _id: 99, to: "a@x.com", template: "welcome", payload: { name: "A" }, status: "sending", sendingAt: new Date(clock.getTime() - 6 * 60_000), attempts: 0, nextAttemptAt: new Date(0) });
  assert.deepEqual(await svc.runRetryTick(), ["sent"]);
});

test("every template renders subject + html + plain text", () => {
  const data = {
    name: "Aqheel", deviceLabel: "Chrome on Windows", location: "Hyderabad, IN", ipMasked: "49.37.*.*",
    at: "2026-11-20T10:00:00Z", reasons: ["Signed in from a device we haven't seen before"],
    revokeUrl: "http://localhost:3000/security/revoke?token=abc", resetUrl: "http://localhost:3000/reset-password?token=xyz",
    attempts: 5, lockMinutes: 15,
  };
  // Task 4 added the billing_* templates; they need their own data and are covered by billing-emails.test.js.
  const accountNames = templateNames.filter((n) => !n.startsWith("billing_"));
  assert.deepEqual([...accountNames].sort(), ["failedAttempts", "newLogin", "passwordChanged", "passwordReset", "securityLinkUsed", "welcome"]);
  for (const name of accountNames) {
    const out = renderTemplate(name, data);
    assert.ok(out.subject && out.html.includes("<html") && out.text.length > 20, name);
    assert.ok(!out.text.includes("<"), `${name}: plain text must not contain HTML`);
  }
});

test("user-controlled values are escaped (<script> in name, device, location)", () => {
  const evil = "<script>alert(1)</script>";
  for (const name of templateNames.filter((n) => !n.startsWith("billing_"))) {
    const { html } = renderTemplate(name, {
      name: evil, deviceLabel: evil, location: evil, ipMasked: evil, reasons: [evil],
      at: "2026-11-20T10:00:00Z", revokeUrl: "javascript:alert(1)", resetUrl: "http://localhost:3000/x",
    });
    assert.ok(!html.includes("<script>"), `${name} leaked a raw <script> tag`);
    assert.ok(!/href="javascript:/i.test(html), `${name} allowed a javascript: link`);
  }
});

test("welcome email has the user's name and the app link; new-login has the revoke link", () => {
  const w = renderTemplate("welcome", { name: "Aqheel Khan" });
  assert.ok(w.subject.includes("Aqheel"));
  assert.ok(w.html.includes("Aqheel") && w.html.includes("http://localhost:3000"));
  assert.ok(w.text.includes("http://localhost:3000"));
  const n = renderTemplate("newLogin", { name: "A", at: "2026-11-20T10:00:00Z", revokeUrl: "http://localhost:3000/security/revoke?token=T" });
  assert.ok(n.html.includes("security/revoke?token=T") && n.text.includes("security/revoke?token=T"));
  assert.ok(n.html.includes("IST"), "time is shown in IST");
});
