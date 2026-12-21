import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);

const S = await import("../validators/billingSchemas.js");
const { default: validate } = await import("../middleware/validate.js");
const { createBillingLimiters, createLimiter } = await import("../middleware/billingLimiters.js");
const { devOnly, simulateAllowed } = await import("../middleware/devOnly.js");
const { errorHandler, notFound } = await import("../middleware/error.middleware.js");
const { default: HttpError } = await import("../utils/HttpError.js");
const { mintSchema } = await import("../controllers/stream.controller.js");

const oid = "a".repeat(24);
const sig = "ab".repeat(32);
const ok = (schema, v) => assert.ok(schema.safeParse(v).success, JSON.stringify(v));
const bad = (schema, v) => assert.ok(!schema.safeParse(v).success, JSON.stringify(v));

test("planCode bodies: good, missing, extra key, bad enum, oversized", () => {
  for (const s of [S.subscribeBody]) {
    ok(s, { planCode: "basic" });
    bad(s, {});
    bad(s, { planCode: "basic", userId: "x" });
    bad(s, { planCode: "gold" });
    bad(s, { planCode: "a".repeat(10000) });
  }
  for (const s of [S.upgradeBody, S.downgradeBody, S.upgradeQuoteQuery]) {
    ok(s, { toPlanCode: "premium" });
    bad(s, {});
    bad(s, { toPlanCode: "premium", amount: 1 });
    bad(s, { toPlanCode: "free" });
  }
});

test("verifyBody: subscription and order kinds", () => {
  const sub = { kind: "subscription", razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_1", razorpay_signature: sig };
  const ord = { kind: "order", razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: sig.toUpperCase() };
  ok(S.verifyBody, sub);
  ok(S.verifyBody, ord);
  bad(S.verifyBody, { ...sub, razorpay_signature: undefined });
  bad(S.verifyBody, { ...sub, status: "active" });
  bad(S.verifyBody, { ...sub, kind: "other" });
  bad(S.verifyBody, { ...sub, razorpay_payment_id: "p".repeat(65) });
  bad(S.verifyBody, { ...sub, razorpay_payment_id: "pay 1;" });
  bad(S.verifyBody, { ...sub, razorpay_signature: "zz".repeat(32) });
  bad(S.verifyBody, { ...ord, razorpay_subscription_id: "sub_1" }); // fields of the other kind
});

test("paymentsQuery: defaults, coercion, bounds", () => {
  assert.deepEqual(S.paymentsQuery.parse({}), { page: 1, limit: 10 });
  assert.deepEqual(S.paymentsQuery.parse({ page: "3", limit: "50" }), { page: 3, limit: 50 });
  for (const q of [{ page: "0" }, { limit: "51" }, { limit: "0" }, { page: "1.5" }, { page: "abc" }, { extra: "1" }]) bad(S.paymentsQuery, q);
});

test("paymentIdParam, leaseBody, leaseReleaseBody, simulateBody", () => {
  ok(S.paymentIdParam, { paymentId: oid });
  bad(S.paymentIdParam, { paymentId: "xyz" });
  bad(S.paymentIdParam, {});
  const lease = { profileId: oid, contentType: "episode", contentId: oid };
  ok(S.leaseBody, lease);
  bad(S.leaseBody, { ...lease, contentType: "series" });
  bad(S.leaseBody, { ...lease, contentId: "nope" });
  bad(S.leaseBody, { profileId: oid, contentType: "movie" });
  bad(S.leaseBody, { ...lease, userId: oid });
  ok(S.leaseReleaseBody, {});
  bad(S.leaseReleaseBody, { a: 1 });
  ok(S.simulateBody, { outcome: "failure" });
  bad(S.simulateBody, { outcome: "maybe" });
  bad(S.simulateBody, {});
  bad(S.simulateBody, { outcome: "success", amount: 1 });
});

test("mint schema: quality must be on the ladder (and stays optional)", () => {
  const base = { contentId: oid };
  ok(mintSchema, base);
  ok(mintSchema, { ...base, quality: 720 });
  bad(mintSchema, { ...base, quality: 999 });
  bad(mintSchema, { ...base, quality: 720.5 });
  ok(S.qualityField, undefined);
});

const listen = (a) => new Promise((r) => { const s = http.createServer(a); s.listen(0, () => r({ s, url: `http://127.0.0.1:${s.address().port}` })); });

test("validate error body: 400 VALIDATION_ERROR with field map, no rejected value in it", async () => {
  const a = express();
  a.use(express.json());
  a.post("/x", validate(S.subscribeBody), (req, res) => res.json({ ok: true, v: req.validated.body }));
  a.use(errorHandler);
  const m = await listen(a);
  try {
    const r = await fetch(`${m.url}/x`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ planCode: "TOPSECRETVALUE" }) });
    const j = await r.json();
    assert.equal(r.status, 400);
    assert.equal(j.code, "VALIDATION_ERROR");
    assert.ok(j.fields.planCode);
    assert.ok(!JSON.stringify(j).includes("TOPSECRETVALUE"));
    const ex = await fetch(`${m.url}/x`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ planCode: "basic", userId: "1" }) });
    assert.equal(ex.status, 400);
    const bm = await fetch(`${m.url}/x`, { method: "POST", headers: { "content-type": "application/json" }, body: "{ bad" });
    assert.equal(bm.status, 400); // malformed JSON still the existing 400 path
    const good = await fetch(`${m.url}/x`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ planCode: "basic" }) });
    assert.deepEqual((await good.json()).v, { planCode: "basic" });
  } finally { m.s.close(); }
});

test("query validation stores on req.validated.query (Express 5 read-only req.query)", async () => {
  const a = express();
  a.get("/p", validate(S.paymentsQuery, "query"), (req, res) => res.json(req.validated.query));
  a.use(errorHandler);
  const m = await listen(a);
  try {
    assert.deepEqual(await (await fetch(`${m.url}/p?page=2`)).json(), { page: 2, limit: 10 });
    assert.equal((await fetch(`${m.url}/p?limit=99`)).status, 400);
  } finally { m.s.close(); }
});

test("error handler passes HttpError extra (maxStreams) to the browser", async () => {
  const a = express();
  a.get("/e", (req, res, next) => next(new HttpError(409, "Too many streams", "STREAM_LIMIT_REACHED", { maxStreams: 2 })));
  a.use(errorHandler);
  const m = await listen(a);
  try {
    const r = await fetch(`${m.url}/e`);
    const j = await r.json();
    assert.equal(r.status, 409);
    assert.equal(j.code, "STREAM_LIMIT_REACHED");
    assert.equal(j.maxStreams, 2);
  } finally { m.s.close(); }
});

test("billingWrite limiter: 21st call in the window is 429 for that user, not for another", async () => {
  const L = createBillingLimiters();
  const a = express();
  a.use((req, res, next) => { req.user = { _id: req.get("x-user") }; next(); });
  a.post("/w", L.billingWrite, (req, res) => res.json({ ok: 1 }));
  a.use(errorHandler);
  const m = await listen(a);
  try {
    const hit = (u) => fetch(`${m.url}/w`, { method: "POST", headers: { "x-user": u } });
    for (let i = 0; i < 20; i++) assert.equal((await hit("u1")).status, 200, `call ${i + 1}`);
    const r = await hit("u1");
    assert.equal(r.status, 429);
    const j = await r.json();
    assert.equal(j.code, "RATE_LIMITED");
    assert.ok(j.retryAfterSec >= 1);
    assert.equal((await hit("u2")).status, 200);
  } finally { m.s.close(); }
});

test("webhookFailures counts only rejected calls; override works; publicRead keys by IP", async () => {
  const L = createBillingLimiters({ webhookFailures: { limit: 2 }, publicRead: { limit: 1 } });
  const a = express();
  a.post("/h", L.webhookFailures, (req, res) => (req.get("x-bad") ? res.status(400).json({}) : res.json({ ok: 1 })));
  a.get("/r", L.publicRead, (req, res) => res.json({ ok: 1 }));
  const m = await listen(a);
  try {
    for (let i = 0; i < 10; i++) assert.equal((await fetch(`${m.url}/h`, { method: "POST" })).status, 200);
    assert.equal((await fetch(`${m.url}/h`, { method: "POST", headers: { "x-bad": "1" } })).status, 400);
    assert.equal((await fetch(`${m.url}/h`, { method: "POST", headers: { "x-bad": "1" } })).status, 400);
    assert.equal((await fetch(`${m.url}/h`, { method: "POST" })).status, 429); // limit of 2 failures reached
    assert.equal((await fetch(`${m.url}/r`)).status, 200);
    assert.equal((await fetch(`${m.url}/r`)).status, 429);
  } finally { m.s.close(); }
});

test("limiter factory can be skipped by an override", async () => {
  const lim = createLimiter({ windowMs: 60000, limit: 1, keyGenerator: () => "k", message: "m", skip: () => true });
  const a = express();
  a.get("/s", lim, (req, res) => res.json({ ok: 1 }));
  const m = await listen(a);
  try {
    for (let i = 0; i < 5; i++) assert.equal((await fetch(`${m.url}/s`)).status, 200);
  } finally { m.s.close(); }
});

test("devOnly: allowed only in simulated + non-production, else 404", async () => {
  const cases = [
    [{ PAYMENT_MODE: "simulated", isProduction: false }, 200],
    [{ PAYMENT_MODE: "simulated", isProduction: true }, 404],
    [{ PAYMENT_MODE: "razorpay", isProduction: false }, 404],
  ];
  for (const [e, status] of cases) {
    assert.equal(simulateAllowed(e), status === 200);
    const a = express();
    a.post("/sim", devOnly(e), (req, res) => res.json({ ok: 1 }));
    a.use(notFound);
    a.use(errorHandler);
    const m = await listen(a);
    try {
      const r = await fetch(`${m.url}/sim`, { method: "POST" });
      assert.equal(r.status, status, JSON.stringify(e));
      if (status === 404) assert.equal((await r.json()).code, "NOT_FOUND");
    } finally { m.s.close(); }
  }
});
