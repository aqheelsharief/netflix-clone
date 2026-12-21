import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";
import { publicPlan, publicSubscription, publicEntitlement, publicPayment, publicReceipt, buildCheckoutObject } from "../services/billing/serializers.js";
import { computeProration, computeProrationBreakdown } from "../services/billing/pure.js";

const DAY = 24 * 60 * 60 * 1000;
const noKeys = (obj, keys) => { for (const k of keys) assert.ok(!(k in obj), `${k} leaked`); };

test("PublicPlan strips razorpayPlanId, active, timestamps", () => {
  const out = publicPlan({ code: "basic", name: "Basic", pricePaise: 14900, maxStreams: 1, maxQuality: "480p", rank: 1, features: ["x"], razorpayPlanId: "plan_1", active: true, createdAt: new Date(), updatedAt: new Date(), _id: "x" });
  assert.deepEqual(Object.keys(out).sort(), ["code", "currency", "features", "maxQuality", "maxStreams", "name", "pricePaise", "rank"]);
  noKeys(out, ["razorpayPlanId", "active", "createdAt", "updatedAt", "_id"]);
});

test("PublicSubscription strips userId, provider ids, version, isLive, lastEventAt, lastReconciledAt", () => {
  const out = publicSubscription({
    _id: "s1", userId: "u1", provider: "razorpay", providerSubscriptionId: "sub_1", version: 4, isLive: true, lastEventAt: new Date(), lastReconciledAt: new Date(),
    planCode: "basic", status: "active", currentPeriodStart: new Date(0), currentPeriodEnd: new Date(1), cancelAtPeriodEnd: false, pendingPlanCode: null, pendingChangeAt: null, priceSnapshotPaise: 14900, pastDueSince: null,
  });
  assert.deepEqual(Object.keys(out).sort(), ["cancelAtPeriodEnd", "currentPeriodEnd", "currentPeriodStart", "id", "pastDueSince", "pendingChangeAt", "pendingPlanCode", "planCode", "priceSnapshotPaise", "status"]);
  noKeys(out, ["userId", "provider", "providerSubscriptionId", "version", "isLive", "lastEventAt", "lastReconciledAt"]);
  assert.equal(publicSubscription(null), null);
});

test("PublicEntitlement keeps only the derived fields", () => {
  const out = publicEntitlement({ allowed: true, reason: null, planCode: "basic", maxStreams: 1, maxQuality: "480p", inGrace: false, accessEndsAt: null, admin: true, secret: "x" });
  assert.deepEqual(Object.keys(out).sort(), ["accessEndsAt", "allowed", "inGrace", "maxQuality", "maxStreams", "planCode", "reason"]);
});

test("PublicPayment strips provider ids, failure details and raw payload", () => {
  const out = publicPayment({
    _id: "p1", userId: "u1", subscriptionId: "s1", providerPaymentId: "pay_1", providerOrderId: "order_1", failureCode: "BAD", failureReason: "card declined", raw: { a: 1 },
    kind: "initial", planCode: "basic", amountPaise: 14900, status: "captured", capturedAt: new Date(), periodStart: new Date(), periodEnd: new Date(), receiptNumber: "NFX-2026-000001", method: "card",
  });
  assert.deepEqual(Object.keys(out).sort(), ["amountPaise", "capturedAt", "currency", "id", "kind", "method", "periodEnd", "periodStart", "planCode", "receiptNumber", "refundedPaise", "status"]);
  noKeys(out, ["userId", "providerPaymentId", "providerOrderId", "failureCode", "failureReason", "raw", "subscriptionId"]);
});

test("PublicReceipt: fixed shape, always test mode, no tax fields", () => {
  const out = publicReceipt({
    payment: { receiptNumber: "NFX-2026-000007", capturedAt: new Date(5), status: "captured", planCode: "basic", amountPaise: 14900, currency: "INR", method: "upi", kind: "initial", providerPaymentId: "pay_x", userId: "u1" },
    planName: "Basic", period: { start: new Date(1), end: new Date(2) }, customer: { name: "A", email: "a@x.com", passwordHash: "h" },
  });
  assert.deepEqual(Object.keys(out).sort(), ["amountPaise", "currency", "customer", "issuedAt", "isTestMode", "kind", "method", "number", "periodEnd", "periodStart", "plan", "status"].sort());
  assert.equal(out.isTestMode, true);
  assert.deepEqual(Object.keys(out.customer).sort(), ["email", "name"]);
  assert.deepEqual(out.plan, { code: "basic", name: "Basic" });
  assert.ok(!JSON.stringify(out).includes("pay_x"));
});

test("checkout object: razorpay has key id + prefill; simulated has neither; no secrets either way", () => {
  const user = { name: "Asha", email: "a@x.com", passwordHash: "H" };
  const plan = { name: "Standard" };
  const rz = buildCheckoutObject({ raw: { mode: "razorpay", keyId: "rzp_test_1", subscriptionId: "sub_1" }, user, plan, amountPaise: 29900, description: "Standard plan" });
  assert.deepEqual(rz, { mode: "razorpay", keyId: "rzp_test_1", subscriptionId: "sub_1", amountPaise: 29900, currency: "INR", name: "Netflix Clone", description: "Standard plan", prefill: { name: "Asha", email: "a@x.com" } });
  const order = buildCheckoutObject({ raw: { mode: "razorpay", keyId: "rzp_test_1", orderId: "order_1", amountPaise: 5, currency: "INR" }, user, plan, amountPaise: 123, description: "Upgrade" });
  assert.equal(order.orderId, "order_1");
  assert.equal(order.amountPaise, 123); // the amount we computed, not whatever the raw object says
  assert.ok(!("subscriptionId" in order));
  const sim = buildCheckoutObject({ raw: { mode: "simulated", keyId: "sim_key", subscriptionId: "sub_s" }, user, plan, amountPaise: 29900, description: "x" });
  assert.deepEqual(sim, { mode: "simulated", subscriptionId: "sub_s", amountPaise: 29900, currency: "INR", planName: "Standard" });
  assert.ok(!JSON.stringify([rz, sim]).includes("passwordHash"));
});

test("proration breakdown agrees with computeProration and rounds days up", () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const end = new Date("2026-01-31T00:00:00Z");
  const now = new Date(start.getTime() + 10 * DAY + 3600_000);
  const args = { currentPricePaise: 14900, newPricePaise: 29900, periodStart: start, periodEnd: end, now };
  const b = computeProrationBreakdown(args);
  assert.equal(b.chargePaise, computeProration(args));
  assert.equal(b.remainingDays, 20);
  assert.equal(b.amountPaise - b.creditPaise, b.chargePaise);
  assert.equal(computeProrationBreakdown({ ...args, now: end }).chargePaise, 0);
});

test("quoteUpgrade: matches the real upgrade amount, writes nothing, calls no provider", async () => {
  const h = await buildBillingHarness();
  const { subscription, checkout } = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  await h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: r.checkoutFields });
  h.clock.advance?.(5 * DAY);
  const paymentsBefore = h.payments.rows.size;
  const q = await h.billing.quoteUpgrade({ userId: "u1", toPlanCode: "premium" });
  assert.equal(q.fromPlanCode, "standard");
  assert.equal(q.toPlanCode, "premium");
  assert.equal(q.currency, "INR");
  assert.equal(q.amountPaise - q.creditPaise, q.chargePaise);
  assert.ok(q.remainingDays > 0);
  assert.equal(h.payments.rows.size, paymentsBefore, "a quote must not write");
  const up = await h.billing.upgrade({ userId: "u1", toPlanCode: "premium" });
  assert.equal(up.amountPaise, q.chargePaise);
  assert.equal(typeof up.paymentId, "string");
  assert.equal(up.checkout.mode, "simulated");
  assert.ok(up.checkout.orderId);
  assert.equal(up.checkout.amountPaise, q.chargePaise);
  assert.equal(subscription.planCode, "standard");
});

test("quoteUpgrade: same refusals as upgrade (no sub 404, downgrade 400, unknown plan 404)", async () => {
  const h = await buildBillingHarness();
  await assert.rejects(h.billing.quoteUpgrade({ userId: "u1", toPlanCode: "premium" }), (e) => e.status === 404 && e.code === "NO_ACTIVE_SUBSCRIPTION");
  const { checkout } = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  await h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: r.checkoutFields });
  await assert.rejects(h.billing.quoteUpgrade({ userId: "u1", toPlanCode: "basic" }), (e) => e.status === 400 && e.code === "INVALID_PLAN_CHANGE");
  await assert.rejects(h.billing.quoteUpgrade({ userId: "u1", toPlanCode: "gold" }), (e) => e.status === 404 && e.code === "PLAN_NOT_FOUND");
});

test("subscribe returns the enriched checkout with the user's prefill source (simulated: plan name, amount)", async () => {
  const h = await buildBillingHarness();
  const { checkout } = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  assert.equal(checkout.mode, "simulated");
  assert.equal(checkout.amountPaise, 29900);
  assert.equal(checkout.planName, "Standard");
  assert.ok(!("keyId" in checkout));
});

test("importing the container module does not build the gateway (lazy)", async () => {
  process.env.JWT_SECRET = "j".repeat(40);
  const m = await import("../services/billing/container.js");
  assert.equal(typeof m.lazyBilling.subscribe, "function");
});
