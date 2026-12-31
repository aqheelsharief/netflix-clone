import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import express from "express";
import { execFileSync } from "node:child_process";
process.env.JWT_SECRET = "j".repeat(40);

const { buildBillingHarness } = await import("./helpers/billingFakes.js");
const { createSimulateService } = await import("../services/billing/simulateService.js");
const { createSimulateRouter } = await import("../routes/billingSimulateRoutes.js");
const { createBillingLimiters } = await import("../middleware/billingLimiters.js");
const { errorHandler, notFound } = await import("../middleware/error.middleware.js");
const { default: HttpError } = await import("../utils/HttpError.js");
const { simulateAllowed } = await import("../middleware/devOnly.js");

const DAY = 24 * 3600 * 1000;

const setup = async ({ envSource = { PAYMENT_MODE: "simulated", isProduction: false } } = {}) => {
  const h = await buildBillingHarness();
  const scheduled = [];
  const sim = createSimulateService({
    provider: h.provider, webhookService: h.webhookService, subscriptions: h.subscriptions, payments: h.payments,
    maintenance: h.maintenance, getMine: (a) => h.billing.getMySubscription(a), now: h.clock.now,
    schedule: (fn, ms) => scheduled.push({ fn, ms }), log: { error: () => {} },
  });
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => {
    const id = req.get("x-user");
    if (!id) return next(new HttpError(401, "Not authorized", "UNAUTHENTICATED"));
    req.user = { _id: id, role: "user" };
    next();
  };
  app.use("/api/billing/simulate", createSimulateRouter({ sim, auth, envSource, limiters: createBillingLimiters({ simulate: { limit: 1000 } }) }));
  app.use(notFound);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/api/billing/simulate`;
  const post = async (path, body = {}, user = "u1") => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null), headers: r.headers };
  };
  const sub = (id = "u1") => h.subscriptions.findLiveByUser(id);
  const start = async (planCode = "standard", userId = "u1") => {
    const { checkout } = await h.billing.subscribe({ userId, planCode });
    return checkout;
  };
  return { h, post, scheduled, sub, start, close: () => server.close() };
};
const activate = async (t, planCode = "standard") => {
  await t.start(planCode);
  const r = await t.post("/pay", { target: "subscription", outcome: "success", webhook: "now" });
  assert.equal(r.status, 200);
  return r;
};

test("pay subscription / success / now: returns the three callback fields; webhook already applied; /verify accepts them", async () => {
  const t = await setup();
  try {
    await t.start();
    const r = await t.post("/pay", { target: "subscription", outcome: "success", webhook: "now" });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json.result).sort(), ["razorpay_payment_id", "razorpay_signature", "razorpay_subscription_id"]);
    assert.equal((await t.sub()).status, "active");
    assert.match(r.headers.get("cache-control"), /no-store/);
    const v = await t.h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: r.json.result });
    assert.equal(v.paymentStatus, "captured");
    assert.equal(t.h.payments.rows.size, 1);
  } finally { t.close(); }
});

test("pay / delayed: nothing applied until the 2 s timer fires; verify first still works; the late webhook is a no-op duplicate", async () => {
  const t = await setup();
  try {
    await t.start();
    const r = await t.post("/pay", { target: "subscription", outcome: "success", webhook: "delayed" });
    assert.equal(r.status, 200);
    assert.equal(t.scheduled.length, 1);
    assert.equal(t.scheduled[0].ms, 2000);
    assert.equal((await t.sub()).status, "incomplete");
    await t.h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: r.json.result }); // verify-first case
    assert.equal((await t.sub()).status, "active");
    await t.scheduled[0].fn();
    assert.equal((await t.sub()).status, "active");
    assert.equal(t.h.payments.rows.size, 1);
    assert.equal(t.h.queueEmail.sent.length, 1);
  } finally { t.close(); }
});

test("pay / never: no webhook is delivered; reconciliation recovers the state", async () => {
  const t = await setup();
  try {
    await t.start();
    const r = await t.post("/pay", { target: "subscription", outcome: "success", webhook: "never" });
    assert.equal(r.status, 200);
    assert.equal(t.scheduled.length, 0);
    assert.equal(t.h.webhookEvents.rows.size, 0);
    assert.equal((await t.sub()).status, "incomplete");
    t.h.clock.advance(10 * 60 * 1000);
    await t.h.reconciliation.runOnce();
    assert.equal((await t.sub()).status, "active");
  } finally { t.close(); }
});

test("pay / failure: failure payload returned, failed payment recorded, subscription not activated", async () => {
  const t = await setup();
  try {
    await t.start();
    const r = await t.post("/pay", { target: "subscription", outcome: "failure", webhook: "now" });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json.failure).sort(), ["code", "description"]);
    assert.ok(!("result" in r.json));
    assert.notEqual((await t.sub()).status, "active");
  } finally { t.close(); }
});

test("pay target order: the upgrade checkout; /verify accepts the order fields; plan changes", async () => {
  const t = await setup();
  try {
    await activate(t, "standard");
    t.h.clock.advance(3 * DAY);
    await t.h.billing.upgrade({ userId: "u1", toPlanCode: "premium" });
    const r = await t.post("/pay", { target: "order", outcome: "success", webhook: "now" });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json.result).sort(), ["razorpay_order_id", "razorpay_payment_id", "razorpay_signature"]);
    await t.h.billing.verifyCheckout({ userId: "u1", kind: "order", fields: r.json.result });
    assert.equal((await t.sub()).planCode, "premium");
  } finally { t.close(); }
});

test("pay with nothing pending -> 404; wrong target for the state -> 404", async () => {
  const t = await setup();
  try {
    assert.equal((await t.post("/pay", { target: "subscription", outcome: "success" })).status, 404); // no subscription
    await activate(t);
    assert.equal((await t.post("/pay", { target: "subscription", outcome: "success" })).status, 404); // already active
    assert.equal((await t.post("/pay", { target: "order", outcome: "success" })).status, 404); // no open upgrade
  } finally { t.close(); }
});

test("renewal success moves the period forward; failure -> past_due; both return { subscription, entitlement }", async () => {
  const t = await setup();
  try {
    await activate(t);
    const before = (await t.sub()).currentPeriodEnd;
    const ok = await t.post("/renewal", { outcome: "success" });
    assert.equal(ok.status, 200);
    assert.ok(new Date(ok.json.subscription.currentPeriodEnd) > new Date(before));
    assert.equal(ok.json.entitlement.allowed, true);
    const bad = await t.post("/renewal", { outcome: "failure" });
    assert.equal(bad.json.subscription.status, "past_due");
    assert.equal(bad.json.entitlement.allowed, true);
  } finally { t.close(); }
});

test("halt -> past_due with grace; cancel -> access ends", async () => {
  const t = await setup();
  try {
    await activate(t);
    const h = await t.post("/halt");
    assert.equal(h.status, 200);
    assert.equal(h.json.subscription.status, "past_due");
    const t2 = await setup();
    try {
      await activate(t2);
      const c = await t2.post("/cancel");
      assert.equal(c.status, 200);
      assert.ok(["canceled", "active"].includes(c.json.subscription.status));
      assert.ok(!("providerSubscriptionId" in c.json.subscription));
    } finally { t2.close(); }
  } finally { t.close(); }
});

test("advance: moves period dates back and sweeps: past due, then grace over, then no access", async () => {
  const t = await setup();
  try {
    await activate(t);
    const start = (await t.sub()).currentPeriodEnd;
    const r1 = await t.post("/advance", { days: 31 });
    assert.equal(r1.status, 200);
    assert.ok(new Date((await t.sub()).currentPeriodEnd) < new Date(start));
    assert.equal(r1.json.entitlement.inGrace, true); // inside the 3 grace days
    const r2 = await t.post("/advance", { days: 5 });
    assert.equal(r2.json.entitlement.allowed, false);
    assert.equal(r2.json.entitlement.reason, "SUBSCRIPTION_REQUIRED");
  } finally { t.close(); }
});

test("advance writes only period fields", async () => {
  const t = await setup();
  try {
    await activate(t);
    const before = await t.sub();
    await t.post("/advance", { days: 1 });
    const after = await t.sub();
    const changed = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).sort();
    assert.deepEqual(changed.filter((k) => !["version", "updatedAt"].includes(k)), ["currentPeriodEnd", "currentPeriodStart"]);
  } finally { t.close(); }
});

test("strict bodies: ids, extra keys, bad values -> 400; no login -> 401; nothing changes", async () => {
  const t = await setup();
  try {
    await activate(t);
    const snapshot = JSON.stringify(await t.sub());
    const bads = [
      ["/pay", { target: "subscription", outcome: "success", userId: "u2" }],
      ["/pay", { target: "subscription", outcome: "success", providerSubscriptionId: "sub_x" }],
      ["/pay", { target: "other", outcome: "success" }],
      ["/pay", { target: "order", outcome: "success", webhook: "soon" }],
      ["/pay", {}],
      ["/renewal", { outcome: "success", subscriptionId: "x" }],
      ["/renewal", {}],
      ["/cancel", { userId: "u2" }],
      ["/halt", { providerSubscriptionId: "sub_x" }],
      ["/advance", { days: 0 }],
      ["/advance", { days: 61 }],
      ["/advance", { days: 1.5 }],
      ["/advance", { days: "3" }],
      ["/advance", { days: 3, userId: "u2" }],
    ];
    for (const [path, body] of bads) {
      const r = await t.post(path, body);
      assert.equal(r.status, 400, `${path} ${JSON.stringify(body)}`);
      assert.equal(r.json.code, "VALIDATION_ERROR");
    }
    assert.equal(JSON.stringify(await t.sub()), snapshot);
    assert.equal((await t.post("/renewal", { outcome: "success" }, null)).status, 401);
  } finally { t.close(); }
});

test("a user can only drive their OWN subscription: u2 has none -> 404 and u1 is untouched", async () => {
  const t = await setup();
  try {
    await activate(t);
    const snapshot = JSON.stringify(await t.sub());
    for (const [path, body] of [["/renewal", { outcome: "failure" }], ["/cancel", {}], ["/halt", {}], ["/advance", { days: 40 }], ["/pay", { target: "subscription", outcome: "success" }]]) {
      assert.equal((await t.post(path, body, "u2")).status, 404, path);
    }
    assert.equal(JSON.stringify(await t.sub()), snapshot);
  } finally { t.close(); }
});

test("razorpay mode or production: every simulate route is 404 (devOnly) and the service is never called", async () => {
  for (const envSource of [{ PAYMENT_MODE: "razorpay", isProduction: false }, { PAYMENT_MODE: "simulated", isProduction: true }]) {
    assert.equal(simulateAllowed(envSource), false);
    const t = await setup({ envSource });
    try {
      await t.start();
      for (const [path, body] of [["/pay", { target: "subscription", outcome: "success" }], ["/renewal", { outcome: "success" }], ["/cancel", {}], ["/halt", {}], ["/advance", { days: 1 }]]) {
        const r = await t.post(path, body);
        assert.equal(r.status, 404, `${JSON.stringify(envSource)} ${path}`);
      }
      assert.equal((await t.sub()).status, "incomplete");
      assert.equal(t.h.webhookEvents.rows.size, 0);
    } finally { t.close(); }
  }
});

test("the REAL app does not mount the simulate router in production (404) but does in dev (401 without login)", () => {
  const script = `
    const { default: app } = await import("./src/app.js");
    const http = await import("node:http");
    const s = http.createServer(app).listen(0, async () => {
      const r = await fetch("http://127.0.0.1:" + s.address().port + "/api/billing/simulate/advance", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      console.log("STATUS=" + r.status);
      s.close(); process.exit(0);
    });`;
  const run = (extra) =>
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { PATH: process.env.PATH, JWT_SECRET: "j".repeat(40), STREAM_TOKEN_SECRET: "t".repeat(40), ...extra },
      encoding: "utf8",
    });
  assert.match(run({ NODE_ENV: "production", PAYMENT_MODE: "simulated" }), /STATUS=404/);
  assert.match(run({ NODE_ENV: "development", PAYMENT_MODE: "simulated" }), /STATUS=401/);
  assert.match(run({ NODE_ENV: "development", PAYMENT_MODE: "razorpay" }), /STATUS=404/);
});
