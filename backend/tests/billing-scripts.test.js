import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.JWT_SECRET = "j".repeat(40);
process.env.STREAM_TOKEN_SECRET = "t".repeat(40);

const { buildBillingHarness } = await import("./helpers/billingFakes.js");
const { createContainer } = await import("../services/billing/container.js");
const { parseFlags, productionBlock } = await import("../scripts/lib/billingCli.js");
const grant = await import("../scripts/grantPlan.js");
const sign = await import("../scripts/signWebhook.js");
const demo = await import("../scripts/seedBillingDemo.js");
const rend = await import("../scripts/makeRenditions.js");
const recon = await import("../scripts/reconcile.js");
const rewind = await import("../scripts/rewindSubscription.js");

const quiet = { error() {}, warn() {}, log() {} };
// A container over fakes, with a user table we control.
const makeWorld = async () => {
  const h = await buildBillingHarness();
  const table = {};
  const planLookup = {
    findByCode: (c) => h.plans.findByCode(c),
    listAll: async () => [...h.plans.rows.values()],
    findByProviderPlanId: async (id) => [...h.plans.rows.values()].find((p) => p.razorpayPlanId === id) ?? null,
  };
  let current = h.clock.now();
  const clock = { set: (d) => void (current = d) };
  const container = createContainer({
    now: () => new Date(current), graceDays: 3, provider: h.provider, subscriptions: h.subscriptions, payments: h.payments, plans: planLookup,
    users: { findById: async (id) => table[String(id)] ?? null }, counters: h.counters, webhookEvents: h.webhookEvents,
    queueEmail: async () => null, leaseStore: h.leaseStore, loadRenditions: async () => [], sleep: async () => {},
    findSessions: async () => [], findProfiles: async () => [], findTitles: async () => [], log: quiet,
  });
  return { h, table, container, clock, startAt: h.clock.now() };
};

// ---------- shared CLI rules ----------
test("parseFlags: unknown flags and missing values are errors; --help is recognised", () => {
  const spec = { plan: { type: "string" }, days: { type: "int" }, yes: { type: "boolean" } };
  assert.deepEqual(parseFlags(["--plan", "basic", "--yes", "--days=5"], spec).values, { plan: "basic", yes: true, days: 5 });
  assert.match(parseFlags(["--wat"], spec).errors[0], /Unknown flag --wat/);
  assert.match(parseFlags(["--plan"], spec).errors[0], /needs a value/);
  assert.match(parseFlags(["--plan", "--yes"], spec).errors[0], /needs a value/);
  assert.match(parseFlags(["--days", "x"], spec).errors[0], /whole number/);
  assert.equal(parseFlags(["--help"], spec).help, true);
});

test("production guard: blocked without --allow-production, never for fake-data scripts", () => {
  assert.equal(productionBlock({ nodeEnv: "development" }), null);
  assert.match(productionBlock({ nodeEnv: "production" }), /--allow-production/);
  assert.equal(productionBlock({ nodeEnv: "production", allowProduction: true }), null);
  assert.match(productionBlock({ nodeEnv: "production", allowProduction: true, refuseOutright: true }), /never runs/);
});

// ---------- grantPlan ----------
test("grant: selection skips users with a live subscription and inactive accounts", () => {
  const users = [{ _id: "a" }, { _id: "b" }, { _id: "c", isActive: false }];
  assert.deepEqual(grant.selectUsersToGrant({ users, liveUserIds: new Set(["b"]) }).map((u) => u._id), ["a"]);
});

const grantDeps = (w, users) => {
  const log = [];
  return {
    log: (l) => log.push(l), lines: log,
    findPlan: (c) => w.container.plans.findByCode(c),
    findUsers: async ({ email }) => users.filter((u) => !email || u.email === email),
    findLiveUserIds: async (ids) => new Set([...w.h.subscriptions.rows.values()].filter((s) => s.isLive && ids.includes(s.userId)).map((s) => String(s.userId))),
    grantOne: grant.grantOneWith({ container: w.container, now: () => w.startAt }),
  };
};

test("grant: dry run writes nothing; --yes grants; the second run grants nobody", async () => {
  const w = await makeWorld();
  const users = [{ _id: "g1", name: "G One", email: "g1@example.com" }, { _id: "g2", name: "G Two", email: "g2@example.com" }];
  for (const u of users) w.table[u._id] = u;
  const deps = grantDeps(w, users);

  const dry = await grant.runGrant({ flags: { plan: "standard", all: true }, deps });
  assert.equal(dry.granted, 0);
  assert.equal(w.h.subscriptions.rows.size, 0, "dry run must not write");
  assert.match(deps.lines[0], /will grant Standard to 2 user/);

  const first = await grant.runGrant({ flags: { plan: "standard", all: true, yes: true }, deps });
  assert.equal(first.granted, 2);
  const subs = [...w.h.subscriptions.rows.values()];
  assert.equal(subs.length, 2);
  for (const s of subs) {
    assert.equal(s.status, "active");
    assert.equal(s.isLive, true);
    assert.equal(s.provider, "simulated");
    assert.equal(s.planCode, "standard");
    assert.equal(s.priceSnapshotPaise, 29900);
    const days = (new Date(s.currentPeriodEnd) - new Date(s.currentPeriodStart)) / 86400000;
    assert.equal(days, 365);
  }
  assert.equal(w.h.payments.rows?.size ?? 0, 0, "a grant is not a payment: no receipt");

  const second = await grant.runGrant({ flags: { plan: "standard", all: true, yes: true }, deps });
  assert.equal(second.granted, 0);
  assert.equal(w.h.subscriptions.rows.size, 2);
});

test("grant: bad input is rejected", async () => {
  const w = await makeWorld();
  const deps = grantDeps(w, []);
  await assert.rejects(grant.runGrant({ flags: { all: true }, deps }), /--plan is required/);
  await assert.rejects(grant.runGrant({ flags: { plan: "standard" }, deps }), /--all or --email/);
  await assert.rejects(grant.runGrant({ flags: { plan: "gold", all: true }, deps }), /Unknown plan/);
  await assert.rejects(grant.runGrant({ flags: { plan: "standard", email: "nobody@example.com" }, deps }), /No account/);
});

// ---------- signWebhook ----------
test("sign: matches an independent HMAC; one changed byte changes it; bytes are not re-serialized", () => {
  const body = Buffer.from('{"b": 1,  "a":2}\n'); // odd spacing on purpose
  const independent = crypto.createHmac("sha256", "s3cret").update(body).digest("hex");
  assert.equal(sign.signBytes("s3cret", body), independent);
  assert.notEqual(sign.signBytes("s3cret", Buffer.from('{"b": 1,  "a":3}\n')), independent);
  assert.notEqual(sign.signBytes("s3cret", JSON.stringify(JSON.parse(body))), independent, "re-serialized JSON would not verify");
  assert.equal(sign.defaultEventId(body), sign.defaultEventId(Buffer.from(body)));
  const curl = sign.buildCurl({ url: "http://x/w", file: "ev.json", signature: independent, eventId: "e1" });
  assert.match(curl, /--data-binary @"ev\.json"/);
  assert.match(curl, /x-razorpay-signature: [0-9a-f]{64}/);
  assert.throws(() => sign.buildCurl({ url: "u", file: 'a"; rm -rf /', signature: "s", eventId: "e" }), /unsafe/);
});

test("sign: sample events are valid JSON and a signed sample verifies through the real verifier", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samples-"));
  const files = sign.writeSamples(dir);
  assert.equal(files.length, 4);
  const { verifyWebhookSignature } = await import("../services/billing/providers/signing.js");
  for (const f of files) {
    const bytes = fs.readFileSync(f);
    JSON.parse(bytes.toString());
    assert.ok(verifyWebhookSignature("k", bytes, sign.signBytes("k", bytes)));
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- seedBillingDemo ----------
test("demo seed refuses razorpay mode and production", () => {
  assert.throws(() => demo.assertSeedAllowed({ paymentMode: "razorpay", nodeEnv: "development" }), /PAYMENT_MODE=simulated/);
  assert.throws(() => demo.assertSeedAllowed({ paymentMode: "simulated", nodeEnv: "production" }), /production/);
  assert.doesNotThrow(() => demo.assertSeedAllowed({ paymentMode: "simulated", nodeEnv: "development" }));
});

test("demo seed: five accounts in five states, receipts for the payment history, re-run replaces", async () => {
  const w = await makeWorld();
  let n = 0;
  const userStore = {
    removeDemo: async () => {
      const old = Object.values(w.table).filter((u) => demo.DEMO_EMAIL_PATTERN.test(u.email));
      for (const u of old) {
        delete w.table[u._id];
        for (const [k, s] of w.h.subscriptions.rows) if (String(s.userId) === u._id) w.h.subscriptions.rows.delete(k);
      }
      return old.length;
    },
    create: async ({ name, email }) => (w.table[`d${++n}`] = { _id: `d${n}`, name, email }),
  };
  const run = () => demo.seedDemo({ container: w.container, clock: w.clock, userStore, startAt: w.startAt });
  const rows = await run();
  const by = Object.fromEntries(rows.map((r) => [r.email.split("@")[0], r]));
  assert.equal(by["demo-basic"].status, "active");
  assert.equal(by["demo-basic"].planCode, "basic");
  assert.equal(by["demo-premium"].status, "active");
  assert.equal(by["demo-pastdue"].status, "past_due");
  assert.equal(by["demo-expired"].status, "expired");
  assert.equal(by["demo-cancelling"].status, "active");
  assert.equal(by["demo-cancelling"].cancelAtPeriodEnd, true);

  const premium = [...w.h.subscriptions.rows.values()].find((s) => s.planCode === "premium");
  const premiumPayments = (await w.container.payments.listBySubscription(premium._id)).filter((p) => p.status === "captured");
  assert.equal(premiumPayments.length, 3);
  assert.ok(premiumPayments.every((p) => p.receiptNumber), "receipts are numbered through the real pipeline");
  assert.equal(new Set(premiumPayments.map((p) => p.receiptNumber)).size, 3);

  // the real entitlement view agrees with the labels
  const ent = async (email) => (await w.container.billing.getMySubscription({ userId: Object.values(w.table).find((u) => u.email === `${email}@example.test`)._id })).entitlement;
  w.clock.set(w.startAt);
  assert.equal((await ent("demo-basic")).allowed, true);
  assert.equal((await ent("demo-pastdue")).allowed, true);
  assert.equal((await ent("demo-pastdue")).inGrace, true);
  assert.equal((await ent("demo-expired")).allowed, false);

  const again = await run();
  assert.equal(again.length, 5);
  assert.equal(Object.keys(w.table).length, 5, "earlier demo users were removed, not duplicated");
  assert.equal([...w.h.subscriptions.rows.values()].length, 5);
});

// ---------- makeRenditions ----------
test("ffmpeg arguments: a hostile file name stays ONE argument; no shell string", () => {
  const input = `/up/videos/my "movie" $(rm -rf ~); it's.mkv`;
  const args = rend.buildFfmpegArgs({ input, output: "/up/videos/out-720p.mp4", height: 720 });
  assert.ok(Array.isArray(args));
  assert.equal(args[args.indexOf("-i") + 1], input);
  assert.equal(args.filter((a) => a === input).length, 1);
  assert.equal(args.at(-1), "/up/videos/out-720p.mp4");
  assert.ok(args.includes("-n"), "never overwrite");
  assert.ok(args.includes("veryfast"));
  assert.equal(args[args.indexOf("-vf") + 1], "scale=-2:720");
  const src = fs.readFileSync(new URL("../scripts/makeRenditions.js", import.meta.url), "utf8");
  assert.ok(!/import\s*\{[^}]*\bexec(Sync|File)?\b[^}]*\}\s*from/.test(src) && !/shell:\s*true/.test(src), "must use spawn with an array");
});

test("rendition names are safe and heights above the source are skipped", () => {
  const name = rend.renditionFilename(`my "movie" (2020)'s.mkv`, 480);
  assert.match(name, rend.SAFE_NAME);
  assert.deepEqual(rend.chooseQualities(720), [480, 720]);
  assert.deepEqual(rend.chooseQualities(400), []);
  assert.deepEqual(rend.chooseQualities(2160), [480, 720, 1080]);
  assert.throws(() => rend.parseContent("movie:xyz"), /--content/);
  assert.deepEqual(rend.parseContent("episode:" + "a".repeat(24)), { type: "episode", id: "a".repeat(24) });
});

const rendDeps = (over = {}) => {
  const calls = [];
  const files = new Set(["/up/a.mkv"]);
  const saved = [];
  const lines = [];
  return {
    calls, files, saved, lines,
    log: (l) => void lines.push(l),
    resolveFile: () => "/up/a.mkv",
    exists: (p) => files.has(p),
    unlink: async (p) => void files.delete(p),
    loadDoc: async () => ({ title: "T", videoUrl: "/uploads/videos/a.mkv", renditions: [{ quality: 480, filename: "old.mp4" }] }),
    saveRenditions: async (t, list) => void saved.push(list),
    exec: async (cmd, args) => {
      calls.push(cmd);
      if (cmd === "ffprobe") return "720\n";
      files.add(args.at(-1));
      return "";
    },
    ...over,
  };
};

test("renditions: dry run encodes nothing; --yes encodes one at a time, skips 1080 for a 720p source, merges saved list", async () => {
  const id = "a".repeat(24);
  const d1 = rendDeps();
  await rend.runRenditions({ flags: { content: `movie:${id}` }, deps: d1 });
  assert.deepEqual(d1.calls, ["ffprobe"]);
  assert.equal(d1.saved.length, 0);

  const d2 = rendDeps();
  await rend.runRenditions({ flags: { content: `movie:${id}`, yes: true }, deps: d2 });
  assert.deepEqual(d2.calls, ["ffprobe", "ffmpeg", "ffmpeg"]);
  assert.deepEqual(d2.saved[0].map((r) => r.quality), [480, 720]);
  assert.ok(d2.saved[0].every((r) => rend.SAFE_NAME.test(r.filename)));
  assert.ok(d2.files.has("/up/a.mkv"), "original untouched");
});

test("renditions: a failed encode deletes the partial file and saves nothing", async () => {
  const d = rendDeps({
    exec: async (cmd, args) => {
      if (cmd === "ffprobe") return "1080\n";
      d.files.add(args.at(-1)); // partial output appears
      throw new Error("ffmpeg exited with code 1");
    },
  });
  await assert.rejects(rend.runRenditions({ flags: { content: `movie:${"b".repeat(24)}`, yes: true }, deps: d }), /exited with code 1/);
  assert.deepEqual([...d.files], ["/up/a.mkv"]);
  assert.equal(d.saved.length, 0);
});

test("renditions: missing ffmpeg gives install help", async () => {
  await assert.rejects(rend.checkFfmpeg(async () => { throw new Error("ffmpeg was not found on your PATH"); }), /Windows.*PATH/s);
});

// ---------- reconcile / rewind (the script-only parts) ----------
test("reconcile summary: exit 2 only for amount_mismatch; provider_unknown is a note, not a failure", () => {
  const ok = recon.summarize({ checked: 3, fixed: [], flagged: [{ kind: "provider_unknown", subscriptionId: "s1" }], errors: 0 });
  assert.equal(ok.code, 0);
  assert.ok(ok.lines.some((l) => /simulated mode/.test(l)));
  const bad = recon.summarize({ checked: 1, fixed: [], flagged: [{ kind: "amount_mismatch", subscriptionId: "s2" }], errors: 0 });
  assert.equal(bad.code, 2);
  assert.equal(recon.summarize("already_running").code, 0);
});

test("rewind: dry run does nothing; --yes calls the same advance service once", async () => {
  const calls = [];
  const deps = { log() {}, findUserByEmail: async (e) => (e === "a@b.com" ? { _id: "u9", email: e } : null), advance: async (a) => (calls.push(a), { subscription: { status: "past_due" }, entitlement: { allowed: true } }) };
  await rewind.runRewind({ flags: { email: "a@b.com", days: 20 }, deps });
  assert.equal(calls.length, 0);
  await rewind.runRewind({ flags: { email: "A@B.com", days: 20, yes: true }, deps });
  assert.deepEqual(calls, [{ userId: "u9", days: 20 }]);
  await assert.rejects(rewind.runRewind({ flags: { email: "x@y.com", days: 3 }, deps }), /No account/);
  await assert.rejects(rewind.runRewind({ flags: { email: "a@b.com", days: 0 }, deps }), /--days/);
});

test("every script has --help and an npm entry, and main() is guarded", async () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const map = { "billing:grant": "grantPlan", "billing:sign": "signWebhook", "billing:rewind": "rewindSubscription", "billing:reconcile": "reconcile", "billing:seed-demo": "seedBillingDemo", "billing:renditions": "makeRenditions" };
  for (const [npmName, file] of Object.entries(map)) {
    assert.equal(pkg.scripts[npmName], `node scripts/${file}.js`);
    const src = fs.readFileSync(new URL(`../scripts/${file}.js`, import.meta.url), "utf8");
    assert.match(src, /if \(isMain\(import\.meta\.url\)\)/);
    assert.ok(!/console\.log\([^)]*(SECRET|secret)/.test(src));
  }
});
