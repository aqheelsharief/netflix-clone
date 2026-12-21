import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import fs from "fs";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);

const { createBillingRouter, buildBillingConfig } = await import("../routes/billingRoutes.js");
const { createWebhookMiddleware, WEBHOOK_PATH } = await import("../routes/billingWebhookRoute.js");
const { errorHandler, notFound } = await import("../middleware/error.middleware.js");
const { default: app } = await import("../src/app.js");

const listen = (a) =>
  new Promise((resolve) => {
    const s = http.createServer(a);
    s.listen(0, () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });

const fakeEnv = (over = {}) => ({
  PAYMENT_MODE: "simulated",
  RAZORPAY_KEY_ID: "rzp_test_abc",
  RAZORPAY_KEY_SECRET: "SUPER-SECRET",
  LEASE_HEARTBEAT_SECONDS: 30,
  LEASE_TTL_SECONDS: 75,
  BILLING_GRACE_DAYS: 3,
  isProduction: false,
  ...over,
});
const plans = [
  { code: "premium", name: "Premium", pricePaise: 49900, maxStreams: 4, maxQuality: "1080p", rank: 3, features: ["a"], razorpayPlanId: "plan_x" },
  { code: "basic", name: "Basic", pricePaise: 14900, maxStreams: 1, maxQuality: "480p", rank: 1, features: [] },
];

let mini, real;
before(async () => {
  const a = express();
  a.use("/api/billing", createBillingRouter({ planService: { listActivePlans: async () => plans }, envSource: fakeEnv() }));
  a.use(notFound);
  a.use(errorHandler);
  mini = await listen(a);
  real = await listen(app);
});
after(() => {
  mini.s.close();
  real.s.close();
});

test("config: public, cached, no secrets, mode simulated hides key id", async () => {
  const r = await fetch(`${mini.url}/api/billing/config`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "public, max-age=60");
  const body = await r.json();
  assert.deepEqual(body.config, {
    mode: "simulated", razorpayKeyId: null, currency: "INR",
    leaseHeartbeatSeconds: 30, leaseTtlSeconds: 75, graceDays: 3, simulateEnabled: true,
  });
  assert.ok(!JSON.stringify(body).includes("SUPER-SECRET"));
});

test("config: razorpay mode exposes key id only, simulate off; production turns simulate off", () => {
  const c = buildBillingConfig(fakeEnv({ PAYMENT_MODE: "razorpay" }));
  assert.equal(c.razorpayKeyId, "rzp_test_abc");
  assert.equal(c.simulateEnabled, false);
  assert.equal(buildBillingConfig(fakeEnv({ isProduction: true })).simulateEnabled, false);
  assert.ok(!JSON.stringify(c).includes("SUPER-SECRET"));
});

test("plans: sorted by rank, public fields only", async () => {
  const body = await (await fetch(`${mini.url}/api/billing/plans`)).json();
  assert.deepEqual(body.plans.map((p) => p.code), ["basic", "premium"]);
  assert.ok(!("razorpayPlanId" in body.plans[1]));
  assert.equal(body.plans[1].rank, 3); // rank is part of PublicPlan (doc 3, 3.1)
});

test("plans: store failure -> 500 via error handler", async () => {
  const a = express();
  a.use("/b", createBillingRouter({ planService: { listActivePlans: async () => { throw new Error("db down"); } }, envSource: fakeEnv() }));
  a.use(errorHandler);
  const m = await listen(a);
  try {
    assert.equal((await fetch(`${m.url}/b/plans`)).status, 500);
  } finally {
    m.s.close();
  }
});

test("unknown billing routes answer 404", async () => {
  assert.equal((await fetch(`${mini.url}/api/billing/subscription`)).status, 404);
});

test("webhook on the REAL app: unsigned/empty/non-JSON bodies -> 400 WEBHOOK_SIGNATURE_INVALID, never a parse error", async () => {
  for (const [body, type] of [
    [undefined, "application/json"],
    ['{"event":"x"}', "application/json"],
    ["{ not json", "application/json"],
    ["hello", "text/plain"],
  ]) {
    const r = await fetch(`${real.url}${WEBHOOK_PATH}`, { method: "POST", headers: { "content-type": type }, body });
    assert.equal(r.status, 400, String(body));
    assert.equal((await r.json()).code, "WEBHOOK_SIGNATURE_INVALID");
  }
});

test("webhook: handler receives exact raw bytes (whitespace preserved)", async () => {
  let seen;
  const a = express();
  a.post(WEBHOOK_PATH, ...createWebhookMiddleware({ handleWebhook: async ({ rawBody, headers }) => { seen = { rawBody, headers }; return { status: "processed" }; } }));
  a.use(express.json());
  a.use(errorHandler);
  const m = await listen(a);
  try {
    const raw = '{ "a" :   1 }\n';
    const r = await fetch(`${m.url}${WEBHOOK_PATH}`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": "s" }, body: raw });
    assert.equal(r.status, 200);
    assert.equal(seen.rawBody.toString("utf8"), raw);
    assert.equal(seen.headers["x-razorpay-signature"], "s");
  } finally {
    m.s.close();
  }
});

test("webhook: body over 1MB -> 413", async () => {
  const r = await fetch(`${real.url}${WEBHOOK_PATH}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x: "a".repeat(1_100_000) }),
  });
  assert.equal(r.status, 413);
});

test("guard: app.js mounts the webhook BEFORE cors() and express.json()", () => {
  const src = fs.readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const hook = src.indexOf("app.post(WEBHOOK_PATH");
  assert.ok(hook > 0);
  assert.ok(hook < src.indexOf("app.use(\n  cors("), "webhook must come before cors");
  assert.ok(hook < src.indexOf("app.use(express.json("), "webhook must come before express.json");
});

test("existing routes still work on the real app (JSON body parser still active)", async () => {
  const r = await fetch(`${real.url}/`);
  assert.equal(r.status, 200);
  const j = await fetch(`${real.url}/api/billing/config`);
  assert.equal(j.status, 200);
});

test("public limiter: 429 RATE_LIMITED after its limit, per IP; config and plans share it", async () => {
  const { createBillingLimiters } = await import("../middleware/billingLimiters.js");
  const a = express();
  a.use("/api/billing", createBillingRouter({ planService: { listActivePlans: async () => plans }, envSource: fakeEnv(), limiters: createBillingLimiters({ publicRead: { limit: 3 } }) }));
  a.use(errorHandler);
  const m = await listen(a);
  try {
    for (let i = 0; i < 3; i += 1) assert.equal((await fetch(`${m.url}/api/billing/plans`)).status, 200);
    const r = await fetch(`${m.url}/api/billing/config`);
    assert.equal(r.status, 429);
    assert.equal((await r.json()).code, "RATE_LIMITED");
  } finally {
    m.s.close();
  }
});

test("public routes need no login and expose only contract fields", async () => {
  const body = await (await fetch(`${mini.url}/api/billing/plans`)).json();
  for (const p of body.plans) assert.deepEqual(Object.keys(p).sort(), ["code", "currency", "features", "maxQuality", "maxStreams", "name", "pricePaise", "rank"]);
});
