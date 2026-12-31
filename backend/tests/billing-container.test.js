import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import fs from "fs";
import path from "path";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);
process.env.STREAM_TOKEN_SECRET = "t".repeat(40);

const { buildBillingHarness } = await import("./helpers/billingFakes.js");
const { createContainer } = await import("../services/billing/container.js");
const { createBillingRouter } = await import("../routes/billingRoutes.js");
const { createSimulateRouter } = await import("../routes/billingSimulateRoutes.js");
const { createWebhookMiddleware, WEBHOOK_PATH } = await import("../routes/billingWebhookRoute.js");
const { createBillingLimiters } = await import("../middleware/billingLimiters.js");
const { errorHandler, notFound } = await import("../middleware/error.middleware.js");
const { default: HttpError } = await import("../utils/HttpError.js");

// ---------- static rules for controllers (doc 4, 1.6) ----------
const controllerFiles = fs.readdirSync(new URL("../controllers", import.meta.url)).filter((f) => /^billing.*\.js$/.test(f));

test("billing controllers: no model imports, no raw req.body use, no body logging, no hand-built sub documents", () => {
  assert.ok(controllerFiles.length >= 3, controllerFiles.join(","));
  for (const f of controllerFiles) {
    const src = fs.readFileSync(path.join(fileURLToPath(new URL("../controllers", import.meta.url)), f), "utf8");
    assert.ok(!/from\s+["'][^"']*\/models\//.test(src), `${f} imports a model`);
    assert.ok(!/console\.(log|info|debug)/.test(src), `${f} logs`);
    assert.ok(!/res\.json\(\s*(sub|subscription|payment|plan|doc)\s*\)/.test(src), `${f} sends a raw document`);
    if (f !== "billingWebhookController.js") assert.ok(!/req\.body/.test(src), `${f} reads req.body (input must come from req.validated)`);
  }
});

test("only the container wires Mongo stores into billing services (routes and controllers import no stores)", () => {
  for (const dir of ["controllers", "routes"]) {
    for (const f of fs.readdirSync(new URL(`../${dir}`, import.meta.url)).filter((x) => /^billing/.test(x))) {
      const src = fs.readFileSync(new URL(`../${dir}/${f}`, import.meta.url), "utf8");
      assert.ok(!/billing\/stores\.js|providers\/index\.js|emailService/.test(src), `${dir}/${f} reaches past the container`);
    }
  }
});

// ---------- the whole backend through a container built from fakes ----------
test("end to end over HTTP on a fake-backed container: subscribe, pay, verify, upgrade, cancel, expire", async () => {
  const h = await buildBillingHarness();
  const planLookup = {
    findByCode: (c) => h.plans.findByCode(c),
    listAll: async () => [...h.plans.rows.values()],
    findByProviderPlanId: async (id) => [...h.plans.rows.values()].find((p) => p.razorpayPlanId === id) ?? null,
  };
  const c = createContainer({
    now: h.clock.now, graceDays: 3, provider: h.provider, subscriptions: h.subscriptions, payments: h.payments, plans: planLookup,
    users: h.users, counters: h.counters, webhookEvents: h.webhookEvents, queueEmail: h.queueEmail, leaseStore: h.leaseStore,
    loadRenditions: async () => [], sleep: async () => {}, findSessions: async () => [], findProfiles: async () => [], findTitles: async () => [],
    log: { error: () => {}, warn: () => {}, log: () => {} },
  });

  const auth = (req, res, next) => {
    const id = req.get("x-user");
    if (!id) return next(new HttpError(401, "Not authorized", "UNAUTHENTICATED"));
    req.user = { _id: id, role: "user" };
    req.session = { sid: "s1" };
    next();
  };
  const L = createBillingLimiters({ billingWrite: { limit: 1000 }, billingRead: { limit: 1000 }, billingVerify: { limit: 1000 }, simulate: { limit: 1000 }, publicRead: { limit: 1000 } });
  const app = express();
  app.post(WEBHOOK_PATH, ...createWebhookMiddleware({ handleWebhook: (a) => c.webhookService.handle(a) }));
  app.use(express.json());
  app.use("/api/billing/simulate", createSimulateRouter({ sim: c.simulate, auth, limiters: L, envSource: { PAYMENT_MODE: "simulated", isProduction: false } }));
  app.use("/api/billing", createBillingRouter({ billing: c.billing, getStreams: c.streamsOverview, auth, limiters: L, planService: { listActivePlans: async () => planLookup.listAll() } }));
  app.use(notFound);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body, user = "u1") => {
    const r = await fetch(`${base}/api/billing${p}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  try {
    // plans are public
    assert.deepEqual((await api("GET", "/plans", undefined, null)).json.plans.map((p) => p.code), ["basic", "standard", "premium"]);
    // 1. no subscription
    assert.equal((await api("GET", "/me")).json.entitlement.allowed, false);
    // 2. subscribe + simulated payment (webhook now) + verify
    const sub = await api("POST", "/subscribe", { planCode: "standard" });
    assert.equal(sub.status, 201);
    assert.equal(sub.json.checkout.mode, "simulated");
    const pay = await api("POST", "/simulate/pay", { target: "subscription", outcome: "success", webhook: "now" });
    assert.equal(pay.status, 200);
    const verify = await api("POST", "/verify", { kind: "subscription", ...pay.json.result });
    assert.equal(verify.json.status, "active");
    assert.equal(verify.json.entitlement.allowed, true);
    assert.equal(h.queueEmail.sent.length, 1);
    // payments + receipt
    const list = await api("GET", "/payments");
    assert.equal(list.json.total, 1);
    // (fake stores do not issue 24-hex ObjectIds, so the receipt route's id check is exercised through the service here)
    const receipt = await c.billing.getReceipt({ userId: "u1", paymentId: list.json.payments[0].id });
    assert.match(receipt.receiptNumber, /^NFX-\d{4}-\d{6}$/);
    await assert.rejects(c.billing.getReceipt({ userId: "u2", paymentId: list.json.payments[0].id }), (e) => e.status === 404);
    // 4. upgrade with proration
    h.clock.advance(5 * 24 * 3600 * 1000);
    const quote = await api("GET", "/upgrade-quote?toPlanCode=premium");
    assert.equal(quote.status, 200);
    const up = await api("POST", "/upgrade", { toPlanCode: "premium" });
    assert.equal(up.json.amountPaise, quote.json.chargePaise);
    const payOrder = await api("POST", "/simulate/pay", { target: "order", outcome: "success", webhook: "now" });
    const verifyOrder = await api("POST", "/verify", { kind: "order", ...payOrder.json.result });
    assert.equal(verifyOrder.json.status, "active");
    assert.equal((await api("GET", "/me")).json.plan.code, "premium");
    // 6. cancel and undo
    assert.equal((await api("POST", "/cancel")).json.subscription.cancelAtPeriodEnd, true);
    assert.equal((await api("POST", "/undo-cancel")).json.subscription.cancelAtPeriodEnd, false);
    // 7-8. failed renewal then time travel past grace
    assert.equal((await api("POST", "/simulate/renewal", { outcome: "failure" })).json.subscription.status, "past_due");
    const gone = await api("POST", "/simulate/advance", { days: 60 });
    assert.equal(gone.json.entitlement.allowed, false);
    // emails were queued through the outbox, each with a dedupe key (no duplicates)
    const keys = h.queueEmail.sent.map((m) => m.dedupeKey).filter(Boolean);
    assert.equal(new Set(keys).size, keys.length);
  } finally {
    server.close();
  }
});
