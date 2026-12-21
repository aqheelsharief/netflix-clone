import test from "node:test";
import assert from "node:assert/strict";
import HttpError from "../utils/HttpError.js";
import { hmacHex, signCheckout, verifyCheckoutSignature, verifyWebhookSignature, safeEqualHex } from "../services/billing/providers/signing.js";
import { normalizeRazorpayEvent, normalizePayment, normalizeSubscription, normalizeNotes } from "../services/billing/providers/normalize.js";
import { createSimulatedProvider } from "../services/billing/providers/simulatedProvider.js";
import { createRazorpayProvider, createRazorpayHttp } from "../services/billing/providers/razorpayProvider.js";

const SECRET = "test_secret";
const T0 = new Date("2026-01-31T10:00:00Z");
const mkSim = (nowFn = () => T0) => {
  let n = 0;
  return createSimulatedProvider({ secret: SECRET, now: nowFn, random: () => String(++n).padStart(4, "0") });
};
const plan = { code: "standard", pricePaise: 29900 };

// ---------- signing ----------
test("signing: checkout signatures verify, tampering and odd input return false", () => {
  const f = { kind: "subscription", paymentId: "pay_1", subscriptionId: "sub_1" };
  const sig = signCheckout("k", f);
  assert.equal(verifyCheckoutSignature("k", { ...f, signature: sig }), true);
  assert.equal(verifyCheckoutSignature("other", { ...f, signature: sig }), false);
  assert.equal(verifyCheckoutSignature("k", { ...f, paymentId: "pay_2", signature: sig }), false);
  for (const bad of [undefined, null, "", "abc", "zz".repeat(32), 123, sig.slice(0, -2)]) {
    assert.equal(verifyCheckoutSignature("k", { ...f, signature: bad }), false);
  }
  assert.equal(verifyCheckoutSignature("", { ...f, signature: sig }), false);
  assert.equal(verifyCheckoutSignature("k", undefined), false);
});

test("signing: order signature uses orderId|paymentId; ids with | are refused", () => {
  const sig = signCheckout("k", { kind: "order", paymentId: "pay_1", orderId: "order_1" });
  assert.equal(sig, hmacHex("k", "order_1|pay_1"));
  assert.throws(() => signCheckout("k", { kind: "subscription", paymentId: "a|b", subscriptionId: "s" }));
});

test("signing: webhook verify is over raw bytes and never throws on length mismatch", () => {
  const raw = Buffer.from('{"a": 1}');
  const sig = hmacHex("w", raw);
  assert.equal(verifyWebhookSignature("w", raw, sig), true);
  assert.equal(verifyWebhookSignature("w", Buffer.from('{"a":1}'), sig), false); // reserialized JSON differs
  assert.equal(verifyWebhookSignature("w", raw, "short"), false);
  assert.equal(verifyWebhookSignature("w", raw, undefined), false);
  assert.equal(verifyWebhookSignature("", raw, hmacHex("", raw)), false);
  assert.equal(verifyWebhookSignature("w", { not: "bytes" }, sig), false);
  assert.equal(safeEqualHex("ab", "abc"), false);
});

// ---------- normalize ----------
test("normalize: notes [] -> {}, payment keeps only whitelisted data", () => {
  assert.deepEqual(normalizeNotes([]), {});
  assert.deepEqual(normalizeNotes({ a: 1, b: "x", c: { d: 1 } }), { a: "1", b: "x" });
  const p = normalizePayment({ id: "pay_1", amount: 100, status: "captured", method: "emi", card: { last4: "1111" }, vpa: "a@b", created_at: 1700000000 });
  assert.equal(p.method, null);
  assert.equal(p.card, undefined);
  assert.equal(p.vpa, undefined);
  assert.equal(p.amountPaise, 100);
  assert.equal(normalizePayment({}), null);
  assert.equal(normalizeSubscription(null), null);
});

test("normalize: unhandled events return null; unknown payment status becomes null", () => {
  assert.equal(normalizeRazorpayEvent({ event: "order.paid" }, { eventId: "e" }), null);
  assert.equal(normalizePayment({ id: "p", status: "weird" }).status, null);
});

// ---------- simulated provider ----------
test("simulated: refuses to build without a secret", () => {
  assert.throws(() => createSimulatedProvider({ secret: "" }));
});

test("simulated: checkout success -> signed fields verify, webhook verifies and normalizes", async () => {
  const sim = mkSim();
  const { providerSubscriptionId, checkout } = await sim.createSubscription({ plan, providerPlanId: "plan_x", appSubscriptionId: "app1", userId: "u1" });
  assert.equal(checkout.mode, "simulated");
  assert.equal(checkout.keySecret, undefined);

  const r = await sim.simulateCheckout({ subscriptionId: providerSubscriptionId });
  assert.equal(
    sim.verifyCheckoutSignature({
      kind: "subscription",
      paymentId: r.checkoutFields.razorpay_payment_id,
      subscriptionId: r.checkoutFields.razorpay_subscription_id,
      signature: r.checkoutFields.razorpay_signature,
    }),
    true,
  );
  assert.equal(sim.verifyWebhookSignature(r.webhook.rawBody, r.webhook.headers["x-razorpay-signature"]), true);

  const ev = sim.parseWebhook(r.webhook.rawBody, r.webhook.headers);
  assert.equal(ev.type, "subscription.activated");
  assert.equal(ev.providerSubscriptionId, providerSubscriptionId);
  assert.equal(ev.notes.appSubscriptionId, "app1");
  assert.equal(ev.payment.amountPaise, 29900);
  assert.equal(ev.payment.status, "captured");
  assert.equal(ev.subscription.currentStart.toISOString(), T0.toISOString());
  assert.equal(ev.subscription.currentEnd.toISOString(), "2026-02-28T10:00:00.000Z"); // Jan 31 + 1 month clamps
  assert.ok(ev.eventId.startsWith("sim_evt_"));
});

test("simulated: tampered body or wrong signature fails verification", async () => {
  const sim = mkSim();
  const { providerSubscriptionId } = await sim.createSubscription({ plan, appSubscriptionId: "a", userId: "u" });
  const { webhook } = await sim.simulateCheckout({ subscriptionId: providerSubscriptionId });
  const tampered = Buffer.from(webhook.rawBody.toString().replace("29900", "1"));
  assert.equal(sim.verifyWebhookSignature(tampered, webhook.headers["x-razorpay-signature"]), false);
  const other = createSimulatedProvider({ secret: "different" });
  assert.equal(other.verifyWebhookSignature(webhook.rawBody, webhook.headers["x-razorpay-signature"]), false);
});

test("simulated: failed checkout has no signed fields and sends payment.failed", async () => {
  const sim = mkSim();
  const { providerSubscriptionId } = await sim.createSubscription({ plan, appSubscriptionId: "a", userId: "u" });
  const r = await sim.simulateCheckout({ subscriptionId: providerSubscriptionId, outcome: "failure" });
  assert.equal(r.checkoutFields, null);
  const ev = sim.parseWebhook(r.webhook.rawBody, r.webhook.headers);
  assert.equal(ev.type, "payment.failed");
  assert.equal(ev.payment.status, "failed");
  assert.ok(ev.payment.failureReason);
  assert.equal((await sim.fetchSubscription(providerSubscriptionId)).status, "created"); // still unpaid
});

test("simulated: renewal moves period forward, applies scheduled plan, renewal failure -> pending, halt", async () => {
  let clock = T0;
  const sim = mkSim(() => clock);
  const { providerSubscriptionId: id } = await sim.createSubscription({ plan, providerPlanId: "plan_std", appSubscriptionId: "a", userId: "u" });
  await sim.simulateCheckout({ subscriptionId: id });
  await sim.changePlan(id, { providerPlanId: "plan_basic", atCycleEnd: true });
  assert.equal((await sim.fetchSubscription(id)).providerPlanId, "plan_std"); // not yet

  const renew = await sim.simulateRenewal(id);
  const ev = sim.parseWebhook(renew.rawBody, renew.headers);
  assert.equal(ev.type, "subscription.charged");
  assert.equal(ev.subscription.paidCount, 2);
  assert.equal(ev.subscription.providerPlanId, "plan_basic");
  assert.equal(ev.subscription.currentStart.toISOString(), "2026-02-28T10:00:00.000Z");

  const fail = await sim.simulateRenewalFailure(id);
  const fev = sim.parseWebhook(fail.rawBody, fail.headers);
  assert.equal(fev.type, "payment.failed");
  assert.equal(fev.providerSubscriptionId, id);
  assert.equal((await sim.fetchSubscription(id)).status, "pending");

  const halt = await sim.simulateHalt(id);
  assert.equal(sim.parseWebhook(halt.rawBody, halt.headers).type, "subscription.halted");
});

test("simulated: cancel at cycle end, resume, immediate cancel, bad states throw 502", async () => {
  const sim = mkSim();
  const { providerSubscriptionId: id } = await sim.createSubscription({ plan, appSubscriptionId: "a", userId: "u" });
  await assert.rejects(() => sim.cancelSubscription(id, { atCycleEnd: true }), (e) => e instanceof HttpError && e.status === 502);
  await sim.simulateCheckout({ subscriptionId: id });
  await sim.cancelSubscription(id, { atCycleEnd: true });
  await sim.resumeSubscription(id);
  await assert.rejects(() => sim.resumeSubscription(id), (e) => e.status === 400);
  const snap = await sim.cancelSubscription(id, { atCycleEnd: false });
  assert.equal(snap.status, "cancelled");
  await assert.rejects(() => sim.cancelSubscription(id, { atCycleEnd: false }), (e) => e.status === 502);
  await assert.rejects(() => sim.simulateCheckout({ subscriptionId: "sub_nope" }), (e) => e.status === 502);
});

test("simulated: upgrade order -> signed order fields, stand-alone payment.captured with notes", async () => {
  const sim = mkSim();
  await assert.rejects(() => sim.createOrder({ amountPaise: 99, receipt: "r" }), TypeError);
  const { providerOrderId, checkout } = await sim.createOrder({ amountPaise: 12000, receipt: "rcpt", notes: { kind: "upgrade", appSubscriptionId: "a1" } });
  assert.equal(checkout.amountPaise, 12000);
  const r = await sim.simulateCheckout({ orderId: providerOrderId });
  assert.equal(
    sim.verifyCheckoutSignature({
      kind: "order",
      paymentId: r.checkoutFields.razorpay_payment_id,
      orderId: r.checkoutFields.razorpay_order_id,
      signature: r.checkoutFields.razorpay_signature,
    }),
    true,
  );
  const ev = sim.parseWebhook(r.webhook.rawBody, r.webhook.headers);
  assert.equal(ev.type, "payment.captured");
  assert.equal(ev.providerSubscriptionId, null); // stand-alone: caller falls back to notes / order id
  assert.equal(ev.notes.kind, "upgrade");
  assert.equal(ev.notes.appSubscriptionId, "a1");
  assert.equal(ev.payment.providerOrderId, providerOrderId);
});

test("simulated: forceDrift changes gateway state silently; reset forgets everything", async () => {
  const sim = mkSim();
  const { providerSubscriptionId: id } = await sim.createSubscription({ plan, appSubscriptionId: "a", userId: "u" });
  await sim.simulateCheckout({ subscriptionId: id });
  sim.forceDrift(id, { status: "cancelled" });
  assert.equal((await sim.fetchSubscription(id)).status, "cancelled");
  sim.reset();
  assert.equal(await sim.fetchSubscription(id), null);
  assert.equal(await sim.fetchPayment("pay_nope"), null);
});

test("simulated: parseWebhook falls back to a body hash id and rejects garbage", () => {
  const sim = mkSim();
  const raw = Buffer.from(JSON.stringify({ event: "subscription.halted", payload: { subscription: { entity: { id: "sub_1", status: "halted" } } } }));
  const a = sim.parseWebhook(raw, {});
  const b = sim.parseWebhook(raw, {});
  assert.equal(a.eventId, b.eventId);
  assert.ok(a.eventId.startsWith("body:"));
  assert.equal(sim.parseWebhook(Buffer.from("not json"), {}), null);
  assert.equal(sim.parseWebhook(Buffer.from('{"event":"order.paid"}'), {}), null);
});

// ---------- razorpay provider (fake HTTP client) ----------
const silent = { error: () => {}, log: () => {}, warn: () => {} };
const mkRzp = (handler, opts = {}) => {
  const calls = [];
  const http = async (method, path, body) => {
    calls.push({ method, path, body });
    return handler(method, path, body);
  };
  const p = createRazorpayProvider({ http, keyId: "rzp_test_abc", keySecret: "sek", webhookSecret: "whsec", log: silent, ...opts });
  return { p, calls };
};

test("razorpay: createSubscription sends plan, total_count, notes; returns only the PUBLIC key id", async () => {
  const { p, calls } = mkRzp(() => ({ id: "sub_R1" }));
  const r = await p.createSubscription({ plan, providerPlanId: "plan_R", appSubscriptionId: "app1", userId: "u1" });
  assert.equal(calls[0].path, "/v1/subscriptions");
  assert.equal(calls[0].body.plan_id, "plan_R");
  assert.ok(calls[0].body.total_count >= 1);
  assert.equal(calls[0].body.notes.appSubscriptionId, "app1");
  assert.deepEqual(r.checkout, { mode: "razorpay", keyId: "rzp_test_abc", subscriptionId: "sub_R1" });
  assert.ok(!JSON.stringify(r).includes("sek"));
});

test("razorpay: ensurePlan creates a monthly INR plan in paise", async () => {
  const { p, calls } = mkRzp(() => ({ id: "plan_R9" }));
  const r = await p.ensurePlan({ code: "basic", name: "Basic", pricePaise: 14900 });
  assert.equal(r.providerPlanId, "plan_R9");
  assert.equal(calls[0].body.period, "monthly");
  assert.equal(calls[0].body.item.amount, 14900);
  assert.equal(calls[0].body.item.currency, "INR");
});

test("razorpay: createOrder enforces the 100-paise minimum and trims receipt", async () => {
  const { p, calls } = mkRzp(() => ({ id: "order_R" }));
  await assert.rejects(() => p.createOrder({ amountPaise: 50, receipt: "r" }), TypeError);
  await assert.rejects(() => p.createOrder({ amountPaise: 150.5, receipt: "r" }), TypeError);
  const r = await p.createOrder({ amountPaise: 5000, receipt: "x".repeat(80), notes: { kind: "upgrade" } });
  assert.equal(calls[0].body.receipt.length, 40);
  assert.equal(r.checkout.orderId, "order_R");
});

test("razorpay: cancel and plan change use the documented endpoints; cannot resume", async () => {
  const { p, calls } = mkRzp(() => ({ id: "sub_R1", status: "active" }));
  await p.cancelSubscription("sub_R1", { atCycleEnd: true });
  assert.deepEqual(calls[0], { method: "POST", path: "/v1/subscriptions/sub_R1/cancel", body: { cancel_at_cycle_end: true } });
  await p.changePlan("sub_R1", { providerPlanId: "plan_B", atCycleEnd: true });
  assert.deepEqual(calls[1], { method: "PATCH", path: "/v1/subscriptions/sub_R1", body: { plan_id: "plan_B", schedule_change_at: "cycle_end" } });
  assert.equal(p.capabilities.revokeScheduledCancel, false);
  await assert.rejects(() => p.resumeSubscription("sub_R1"), (e) => e instanceof HttpError && e.status === 400);
});

test("razorpay: gateway failure becomes a generic 502 and leaks nothing; details are logged", async () => {
  const logged = [];
  const boom = Object.assign(new Error("razorpay 400"), { status: 400, gatewayCode: "BAD_REQUEST_ERROR", gatewayDescription: "The id provided does not exist" });
  const { p } = mkRzp(
    () => {
      throw boom;
    },
    { log: { error: (m) => logged.push(m) } },
  );
  await assert.rejects(
    () => p.cancelSubscription("sub_x", { atCycleEnd: false }),
    (e) => e instanceof HttpError && e.status === 502 && e.code === "PAYMENT_PROVIDER_ERROR" && !/does not exist/.test(e.message),
  );
  assert.equal(logged.length, 1);
  assert.match(logged[0], /BAD_REQUEST_ERROR/);
  assert.ok(!logged[0].includes("sek"));
});

test("razorpay: network error -> 502; fetch of unknown id (404) -> null", async () => {
  const net = mkRzp(() => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(() => net.p.createOrder({ amountPaise: 500, receipt: "r" }), (e) => e.status === 502);
  const nf = mkRzp(() => {
    throw Object.assign(new Error("x"), { status: 404 });
  });
  assert.equal(await nf.p.fetchSubscription("sub_x"), null);
  assert.equal(await nf.p.fetchPayment("pay_x"), null);
  const bad = mkRzp(() => {
    throw Object.assign(new Error("x"), { status: 500 });
  });
  await assert.rejects(() => bad.p.fetchSubscription("sub_x"), (e) => e.status === 502);
});

test("razorpay: ids are URL-encoded in paths", async () => {
  const { p, calls } = mkRzp(() => ({ id: "sub_1", status: "active" }));
  await p.fetchSubscription("a/b?c");
  assert.equal(calls[0].path, "/v1/subscriptions/a%2Fb%3Fc");
});

test("razorpay: listSubscriptionPayments reads invoices then payments, skips invoices without payment", async () => {
  const { p } = mkRzp((m, path) => {
    if (path.startsWith("/v1/invoices")) return { items: [{ id: "inv_1", payment_id: "pay_1" }, { id: "inv_2" }] };
    return { id: "pay_1", amount: 14900, status: "captured", method: "upi", created_at: 1700000000 };
  });
  const list = await p.listSubscriptionPayments("sub_1");
  assert.equal(list.length, 1);
  assert.equal(list[0].providerInvoiceId, "inv_1");
  assert.equal(list[0].method, "upi");
});

test("razorpay: webhook and checkout verification use the right secrets", () => {
  const { p } = mkRzp(() => ({}));
  const raw = Buffer.from('{"event":"subscription.halted","payload":{"subscription":{"entity":{"id":"sub_1","status":"halted"}}}}');
  assert.equal(p.verifyWebhookSignature(raw, hmacHex("whsec", raw)), true);
  assert.equal(p.verifyWebhookSignature(raw, hmacHex("sek", raw)), false); // key secret must not work for webhooks
  const sig = signCheckout("sek", { kind: "subscription", paymentId: "pay_1", subscriptionId: "sub_1" });
  assert.equal(p.verifyCheckoutSignature({ kind: "subscription", paymentId: "pay_1", subscriptionId: "sub_1", signature: sig }), true);
  const ev = p.parseWebhook(raw, { "x-razorpay-event-id": "evt_9" });
  assert.equal(ev.eventId, "evt_9");
  assert.equal(ev.type, "subscription.halted");
});

test("razorpay http client: Basic auth, JSON body, error mapping, timeout signal", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return { ok: false, status: 400, text: async () => JSON.stringify({ error: { code: "BAD_REQUEST_ERROR", description: "nope" } }) };
  };
  const http = createRazorpayHttp({ keyId: "id", keySecret: "sec", baseUrl: "https://x.test", fetchImpl });
  await assert.rejects(() => http("POST", "/v1/orders", { a: 1 }), (e) => e.status === 400 && e.gatewayCode === "BAD_REQUEST_ERROR");
  assert.equal(seen.url, "https://x.test/v1/orders");
  assert.equal(seen.init.headers.authorization, `Basic ${Buffer.from("id:sec").toString("base64")}`);
  assert.equal(seen.init.body, '{"a":1}');
  assert.ok(seen.init.signal);

  const ok = createRazorpayHttp({ keyId: "i", keySecret: "s", fetchImpl: async () => ({ ok: true, status: 200, text: async () => "not json" }) });
  assert.equal(await ok("GET", "/x"), null);
});

test("provider contract: both providers expose the same method set", () => {
  const sim = mkSim();
  const { p } = mkRzp(() => ({}));
  const shared = ["ensurePlan", "createSubscription", "createOrder", "fetchSubscription", "fetchPayment", "listSubscriptionPayments", "cancelSubscription", "changePlan", "resumeSubscription", "verifyCheckoutSignature", "verifyWebhookSignature", "parseWebhook", "capabilities", "name"];
  for (const k of shared) {
    assert.ok(k in sim, `simulated missing ${k}`);
    assert.ok(k in p, `razorpay missing ${k}`);
  }
});
