import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);

const { createBillingRouter } = await import("../routes/billingRoutes.js");
const { createBillingLimiters } = await import("../middleware/billingLimiters.js");
const { errorHandler, notFound } = await import("../middleware/error.middleware.js");
const { default: HttpError } = await import("../utils/HttpError.js");

const oid = "a".repeat(24);
const sig = "ab".repeat(32);

// Every fake service answer is stuffed with fields that must NEVER reach the client.
const LEAKY = { userId: "U-SECRET", provider: "razorpay", providerSubscriptionId: "sub_SECRET", version: 9, isLive: true, lastEventAt: 1, lastReconciledAt: 1, razorpayPlanId: "plan_SECRET", providerPaymentId: "pay_SECRET", failureCode: "F", failureReason: "R", raw: { x: 1 } };
const SECRET_WORDS = ["U-SECRET", "sub_SECRET", "plan_SECRET", "pay_SECRET", "lastReconciledAt", "failureReason", "isLive"];
const rawSub = { _id: "s1", planCode: "standard", status: "active", currentPeriodStart: "2026-01-01T00:00:00.000Z", currentPeriodEnd: "2026-02-01T00:00:00.000Z", cancelAtPeriodEnd: false, pendingPlanCode: null, pendingChangeAt: null, priceSnapshotPaise: 29900, pastDueSince: null, ...LEAKY };
const rawPlan = { code: "standard", name: "Standard", pricePaise: 29900, maxStreams: 2, maxQuality: "720p", rank: 2, features: [], active: true, ...LEAKY };
const ent = { allowed: true, reason: null, planCode: "standard", maxStreams: 2, maxQuality: "720p", inGrace: false, accessEndsAt: null, ...LEAKY };

const calls = [];
let failWith = null;
const rec = (name, result) => async (arg) => {
  calls.push([name, arg]);
  if (failWith) throw failWith;
  return typeof result === "function" ? result(arg) : result;
};
const billing = {
  getMySubscription: rec("getMySubscription", { subscription: rawSub, plan: rawPlan, pendingPlan: null, entitlement: ent }),
  subscribe: rec("subscribe", { subscription: rawSub, checkout: { mode: "simulated", subscriptionId: "sub_1", amountPaise: 29900, currency: "INR", planName: "Standard" } }),
  verifyCheckout: rec("verifyCheckout", { subscription: rawSub, paymentStatus: "captured" }),
  cancel: rec("cancel", { subscription: { ...rawSub, cancelAtPeriodEnd: true } }),
  undoCancel: rec("undoCancel", { subscription: rawSub }),
  quoteUpgrade: rec("quoteUpgrade", { fromPlanCode: "standard", toPlanCode: "premium", amountPaise: 1, creditPaise: 1, chargePaise: 100, currency: "INR", periodEnd: "2026-02-01T00:00:00.000Z", remainingDays: 3 }),
  upgrade: rec("upgrade", { checkout: { mode: "simulated", orderId: "order_1", amountPaise: 100, currency: "INR", planName: "Premium" }, paymentId: oid, amountPaise: 100, toPlanCode: "premium" }),
  downgrade: rec("downgrade", { subscription: { ...rawSub, pendingPlanCode: "basic" } }),
  cancelScheduledDowngrade: rec("cancelScheduledDowngrade", { subscription: rawSub }),
  listMyPayments: rec("listMyPayments", (a) => ({ items: [{ _id: "p1", kind: "initial", planCode: "standard", amountPaise: 29900, status: "captured", ...LEAKY }], page: a.page, limit: a.limit, total: 25 })),
  getReceipt: rec("getReceipt", { payment: { _id: "p1", kind: "initial", planCode: "standard", amountPaise: 29900, status: "captured", capturedAt: "2026-01-01T00:00:00.000Z", receiptNumber: "NFX-2026-000001", ...LEAKY }, planName: "Standard", period: { start: "a", end: "b" }, customer: { name: "A", email: "a@x.com", passwordHash: "H-SECRET" } }),
};

// Fake login: header x-user = user id, absent = 401.
const auth = (req, res, next) => {
  const id = req.get("x-user");
  if (!id) return next(new HttpError(401, "Not authorized", "UNAUTHENTICATED"));
  req.user = { _id: id };
  next();
};

let server, url;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/billing", createBillingRouter({ billing, auth, planService: { listActivePlans: async () => [] }, limiters: createBillingLimiters({ billingWrite: { limit: 1000 }, billingRead: { limit: 1000 }, billingVerify: { limit: 1000 } }) }));
  app.use(notFound);
  app.use(errorHandler);
  await new Promise((r) => { server = http.createServer(app); server.listen(0, r); });
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = async (method, path, { body, user = "u1" } = {}) => {
  calls.length = 0;
  const r = await fetch(`${url}/api/billing${path}`, {
    method,
    headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { r, json, text };
};
const noLeak = (text) => { for (const w of SECRET_WORDS) assert.ok(!text.includes(w), `leaked ${w}`); };
const noStoreHeader = (r) => assert.match(r.headers.get("cache-control") ?? "", /no-store/);

test("every authenticated route answers 401 without a login, and never calls the service", async () => {
  const routes = [["GET", "/me"], ["POST", "/subscribe"], ["POST", "/verify"], ["POST", "/cancel"], ["POST", "/undo-cancel"], ["GET", "/upgrade-quote?toPlanCode=premium"], ["POST", "/upgrade"], ["POST", "/downgrade"], ["DELETE", "/downgrade"], ["GET", "/payments"], ["GET", `/payments/${oid}/receipt`]];
  for (const [m, p] of routes) {
    const { r, json } = await call(m, p, { user: null, body: m === "POST" ? {} : undefined });
    assert.equal(r.status, 401, `${m} ${p}`);
    assert.equal(json.code, "UNAUTHENTICATED");
    assert.equal(calls.length, 0);
  }
});

test("GET /me: shape, no-store, no leaks; null subscription for a new user", async () => {
  const { r, json, text } = await call("GET", "/me");
  assert.equal(r.status, 200);
  noStoreHeader(r);
  assert.equal(json.subscription.id, "s1");
  assert.equal(json.plan.code, "standard");
  assert.equal(json.pendingPlan, null);
  assert.equal(json.entitlement.allowed, true);
  noLeak(text);
  assert.deepEqual(calls[0], ["getMySubscription", { userId: "u1" }]);
  const none = billing.getMySubscription;
  billing.getMySubscription = async () => ({ subscription: null, plan: null, pendingPlan: null, entitlement: { allowed: false, reason: "SUBSCRIPTION_REQUIRED" } });
  const empty = await call("GET", "/me");
  billing.getMySubscription = none;
  assert.equal(empty.json.subscription, null);
  assert.equal(empty.json.plan, null);
  assert.equal(empty.json.entitlement.allowed, false);
});

test("POST /subscribe: 201 { subscription, checkout }; userId from the login only; strict body", async () => {
  const ok = await call("POST", "/subscribe", { body: { planCode: "standard" } });
  assert.equal(ok.r.status, 201);
  assert.equal(ok.json.checkout.mode, "simulated");
  assert.equal(ok.json.subscription.planCode, "standard");
  noLeak(ok.text);
  assert.deepEqual(calls[0], ["subscribe", { userId: "u1", planCode: "standard" }]);
  for (const body of [{ planCode: "standard", userId: "u2" }, { planCode: "standard", status: "active" }, { planCode: "standard", amount: 1 }, {}, { planCode: "gold" }]) {
    const bad = await call("POST", "/subscribe", { body });
    assert.equal(bad.r.status, 400, JSON.stringify(body));
    assert.equal(bad.json.code, "VALIDATION_ERROR");
    assert.equal(calls.length, 0);
  }
});

test("POST /subscribe errors: 404 PLAN_NOT_FOUND, 409 SUBSCRIPTION_ALREADY_ACTIVE, 502 PAYMENT_PROVIDER_ERROR", async () => {
  for (const [status, code] of [[404, "PLAN_NOT_FOUND"], [409, "SUBSCRIPTION_ALREADY_ACTIVE"], [502, "PAYMENT_PROVIDER_ERROR"]]) {
    failWith = new HttpError(status, "x", code);
    const { r, json } = await call("POST", "/subscribe", { body: { planCode: "standard" } });
    failWith = null;
    assert.equal(r.status, status);
    assert.equal(json.code, code);
  }
});

test("POST /verify: captured -> active; other -> processing; 400 PAYMENT_SIGNATURE_INVALID; 404; strict body", async () => {
  const body = { kind: "subscription", razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_1", razorpay_signature: sig };
  const ok = await call("POST", "/verify", { body });
  assert.equal(ok.r.status, 200);
  assert.equal(ok.json.status, "active");
  assert.equal(ok.json.entitlement.allowed, true);
  assert.equal(ok.json.subscription.id, "s1");
  noLeak(ok.text);
  assert.equal(calls[0][1].kind, "subscription");
  assert.equal(calls[0][1].fields.razorpay_payment_id, "pay_1");
  assert.ok(!("kind" in calls[0][1].fields));

  const orig = billing.verifyCheckout;
  billing.verifyCheckout = async () => ({ subscription: rawSub, paymentStatus: "authorized" });
  const proc = await call("POST", "/verify", { body });
  billing.verifyCheckout = orig;
  assert.equal(proc.json.status, "processing");

  const order = await call("POST", "/verify", { body: { kind: "order", razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: sig } });
  assert.equal(order.r.status, 200);

  for (const [status, code] of [[400, "PAYMENT_SIGNATURE_INVALID"], [404, "NO_ACTIVE_SUBSCRIPTION"]]) {
    failWith = new HttpError(status, "x", code);
    const { r, json } = await call("POST", "/verify", { body });
    failWith = null;
    assert.equal(r.status, status);
    assert.equal(json.code, code);
  }
  for (const bad of [{ ...body, userId: "u2" }, { ...body, status: "active" }, { ...body, razorpay_signature: "short" }, { kind: "subscription" }]) {
    const r = await call("POST", "/verify", { body: bad });
    assert.equal(r.r.status, 400);
    assert.equal(r.json.code, "VALIDATION_ERROR");
  }
});

test("POST /cancel and /undo-cancel: { subscription }, 404 and 400 errors", async () => {
  const c = await call("POST", "/cancel");
  assert.equal(c.r.status, 200);
  assert.equal(c.json.subscription.cancelAtPeriodEnd, true);
  noLeak(c.text);
  noStoreHeader(c.r);
  const u = await call("POST", "/undo-cancel");
  assert.equal(u.r.status, 200);
  assert.equal(u.json.subscription.cancelAtPeriodEnd, false);
  failWith = new HttpError(404, "x", "NO_ACTIVE_SUBSCRIPTION");
  assert.equal((await call("POST", "/cancel")).r.status, 404);
  assert.equal((await call("POST", "/undo-cancel")).r.status, 404);
  failWith = new HttpError(400, "x", "INVALID_PLAN_CHANGE");
  const bad = await call("POST", "/undo-cancel");
  failWith = null;
  assert.equal(bad.r.status, 400);
  assert.equal(bad.json.code, "INVALID_PLAN_CHANGE");
});

test("GET /upgrade-quote: fields, query validation, errors", async () => {
  const ok = await call("GET", "/upgrade-quote?toPlanCode=premium");
  assert.equal(ok.r.status, 200);
  assert.deepEqual(Object.keys(ok.json).filter((k) => k !== "success").sort(), ["amountPaise", "chargePaise", "creditPaise", "currency", "fromPlanCode", "periodEnd", "remainingDays", "toPlanCode"]);
  noStoreHeader(ok.r);
  assert.deepEqual(calls[0], ["quoteUpgrade", { userId: "u1", toPlanCode: "premium" }]);
  for (const q of ["", "?toPlanCode=gold", "?toPlanCode=premium&userId=u2"]) {
    const bad = await call("GET", `/upgrade-quote${q}`);
    assert.equal(bad.r.status, 400, q);
  }
  failWith = new HttpError(404, "x", "NO_ACTIVE_SUBSCRIPTION");
  assert.equal((await call("GET", "/upgrade-quote?toPlanCode=premium")).r.status, 404);
  failWith = new HttpError(400, "x", "INVALID_PLAN_CHANGE");
  assert.equal((await call("GET", "/upgrade-quote?toPlanCode=premium")).json.code, "INVALID_PLAN_CHANGE");
  failWith = null;
});

test("POST /upgrade: 201 { checkout, paymentId, amountPaise, toPlanCode }; errors incl. 502; strict body", async () => {
  const ok = await call("POST", "/upgrade", { body: { toPlanCode: "premium" } });
  assert.equal(ok.r.status, 201);
  assert.deepEqual(Object.keys(ok.json).filter((k) => k !== "success").sort(), ["amountPaise", "checkout", "paymentId", "toPlanCode"]);
  assert.deepEqual(calls[0], ["upgrade", { userId: "u1", toPlanCode: "premium" }]);
  for (const body of [{ toPlanCode: "premium", amountPaise: 1 }, { toPlanCode: "premium", userId: "u2" }, {}, { toPlanCode: "x" }]) {
    assert.equal((await call("POST", "/upgrade", { body })).r.status, 400);
  }
  for (const [status, code] of [[404, "NO_ACTIVE_SUBSCRIPTION"], [400, "INVALID_PLAN_CHANGE"], [502, "PAYMENT_PROVIDER_ERROR"]]) {
    failWith = new HttpError(status, "x", code);
    const e = await call("POST", "/upgrade", { body: { toPlanCode: "premium" } });
    failWith = null;
    assert.equal(e.r.status, status);
    assert.equal(e.json.code, code);
  }
});

test("POST /downgrade and DELETE /downgrade: { subscription } and errors", async () => {
  const d = await call("POST", "/downgrade", { body: { toPlanCode: "basic" } });
  assert.equal(d.r.status, 200);
  assert.equal(d.json.subscription.pendingPlanCode, "basic");
  noLeak(d.text);
  assert.deepEqual(calls[0], ["downgrade", { userId: "u1", toPlanCode: "basic" }]);
  assert.equal((await call("POST", "/downgrade", { body: { toPlanCode: "basic", userId: "u2" } })).r.status, 400);
  const del = await call("DELETE", "/downgrade");
  assert.equal(del.r.status, 200);
  assert.equal(del.json.subscription.id, "s1");
  for (const [status, code] of [[404, "NO_ACTIVE_SUBSCRIPTION"], [400, "INVALID_PLAN_CHANGE"], [502, "PAYMENT_PROVIDER_ERROR"]]) {
    failWith = new HttpError(status, "x", code);
    const a = await call("POST", "/downgrade", { body: { toPlanCode: "basic" } });
    const b = await call("DELETE", "/downgrade");
    failWith = null;
    assert.equal(a.r.status, status);
    assert.equal(b.r.status, status);
  }
});

test("GET /payments: default limit 10, paging fields, hasMore, bounds, no leaks, no-store", async () => {
  const d = await call("GET", "/payments");
  assert.equal(d.r.status, 200);
  assert.deepEqual([d.json.page, d.json.limit, d.json.total, d.json.hasMore], [1, 10, 25, true]);
  assert.equal(d.json.payments.length, 1);
  assert.equal(d.json.payments[0].id, "p1");
  noLeak(d.text);
  noStoreHeader(d.r);
  assert.deepEqual(calls[0], ["listMyPayments", { userId: "u1", page: 1, limit: 10 }]);
  const last = await call("GET", "/payments?page=3&limit=10");
  assert.equal(last.json.hasMore, false);
  for (const q of ["?page=0", "?limit=51", "?limit=abc", "?userId=u2"]) assert.equal((await call("GET", `/payments${q}`)).r.status, 400, q);
});

test("GET /payments/:id/receipt: shape, test mode, 404 for not yours / missing, bad id 400", async () => {
  const ok = await call("GET", `/payments/${oid}/receipt`);
  assert.equal(ok.r.status, 200);
  assert.equal(ok.json.receipt.isTestMode, true);
  assert.equal(ok.json.receipt.number, "NFX-2026-000001");
  assert.equal(ok.json.receipt.customer.email, "a@x.com");
  assert.ok(!ok.text.includes("H-SECRET"));
  noLeak(ok.text);
  noStoreHeader(ok.r);
  assert.deepEqual(calls[0], ["getReceipt", { userId: "u1", paymentId: oid }]);
  failWith = new HttpError(404, "Receipt not found", "NO_ACTIVE_SUBSCRIPTION");
  assert.equal((await call("GET", `/payments/${oid}/receipt`)).r.status, 404);
  failWith = null;
  assert.equal((await call("GET", "/payments/not-an-id/receipt")).r.status, 400);
});

test("unknown billing paths are plain 404 (nothing answers 501 any more)", async () => {
  assert.equal((await call("POST", "/simulate/pay", { body: {} })).r.status, 404);
  assert.equal((await call("GET", "/nope")).r.status, 404);
});

test("verify with a malformed signature fails validation and never reaches the service", async () => {
  const good = { kind: "subscription", razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_1" };
  for (const razorpay_signature of ["short", "z".repeat(64), "", undefined]) {
    const r = await call("POST", "/verify", { body: { ...good, razorpay_signature } });
    assert.equal(r.r.status, 400);
    assert.equal(r.json.code, "VALIDATION_ERROR");
    assert.equal(calls.length, 0);
  }
});

test("no-store on every authenticated billing response", async () => {
  const sigBody = { kind: "subscription", razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_1", razorpay_signature: sig };
  for (const [m, p, b] of [
    ["POST", "/subscribe", { planCode: "basic" }], ["POST", "/verify", sigBody], ["POST", "/upgrade", { toPlanCode: "premium" }],
    ["POST", "/downgrade", { toPlanCode: "basic" }], ["DELETE", "/downgrade"], ["POST", "/cancel"], ["POST", "/undo-cancel"],
    ["GET", "/me"], ["GET", "/payments"], ["GET", "/upgrade-quote?toPlanCode=premium"], ["GET", `/payments/${oid}/receipt`],
  ]) {
    const r = await call(m, p, { body: b });
    assert.ok(r.r.status < 300, `${m} ${p} -> ${r.r.status}`);
    noStoreHeader(r.r);
  }
});

test("write limiter on the real router is keyed per user", async () => {
  const a = express();
  a.use(express.json());
  a.use("/api/billing", createBillingRouter({ billing, auth, planService: { listActivePlans: async () => [] }, limiters: createBillingLimiters({ billingWrite: { limit: 2 } }) }));
  a.use(errorHandler);
  const s = http.createServer(a);
  await new Promise((r) => s.listen(0, r));
  const u = `http://127.0.0.1:${s.address().port}/api/billing/cancel`;
  const hit = (user) => fetch(u, { method: "POST", headers: { "x-user": user } });
  try {
    assert.equal((await hit("u1")).status, 200);
    assert.equal((await hit("u1")).status, 200);
    assert.equal((await hit("u1")).status, 429);
    assert.equal((await hit("u2")).status, 200); // another user is not throttled by u1
  } finally { s.close(); }
});
