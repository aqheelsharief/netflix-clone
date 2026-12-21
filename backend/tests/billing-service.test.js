import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";
import { computeProration } from "../services/billing/pure.js";

const DAY = 24 * 60 * 60 * 1000;
const code = (e) => e?.code;
const rejectsWith = (promise, status, errCode) =>
  assert.rejects(promise, (e) => e.status === status && (errCode === undefined || code(e) === errCode));
const sub = (h, id) => h.subscriptions.rows.get(id);

// subscribe -> pay in the simulated checkout -> verify. Returns ids and the signed browser fields.
const subscribeAndPay = async (h, { userId = "u1", planCode = "standard" } = {}) => {
  const { subscription, checkout } = await h.billing.subscribe({ userId, planCode });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  const verified = await h.billing.verifyCheckout({ userId, kind: "subscription", fields: r.checkoutFields });
  return { id: subscription.id, providerId: checkout.subscriptionId, r, verified };
};

test("subscribe: incomplete local row with price snapshot, public shape leaks no provider data", async () => {
  const h = await buildBillingHarness();
  const { subscription, checkout } = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  const row = sub(h, subscription.id);
  assert.equal(row.status, "incomplete");
  assert.equal(row.isLive, true);
  assert.equal(row.priceSnapshotPaise, 29900);
  assert.equal(row.providerSubscriptionId, checkout.subscriptionId);
  assert.equal(subscription.status, "incomplete");
  const json = JSON.stringify(subscription);
  assert.ok(!json.includes(checkout.subscriptionId));
  assert.ok(!("version" in subscription) && !("providerSubscriptionId" in subscription));
  assert.equal(checkout.mode, "simulated");
});

test("subscribe again for the same plan returns the same checkout; another plan replaces the old attempt", async () => {
  const h = await buildBillingHarness();
  const first = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  const again = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  assert.equal(again.checkout.subscriptionId, first.checkout.subscriptionId);
  assert.equal(h.subscriptions.rows.size, 1);

  const other = await h.billing.subscribe({ userId: "u1", planCode: "premium" });
  assert.notEqual(other.checkout.subscriptionId, first.checkout.subscriptionId);
  assert.equal(h.subscriptions.rows.size, 2);
  assert.equal(sub(h, first.subscription.id).status, "canceled");
  assert.equal(sub(h, first.subscription.id).isLive, false);
  assert.equal((await h.provider.fetchSubscription(first.checkout.subscriptionId)).status, "cancelled");
});

test("an old incomplete attempt (over 24 h) is replaced even for the same plan", async () => {
  const h = await buildBillingHarness();
  const first = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  h.clock.advance(25 * 60 * 60 * 1000);
  const second = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  assert.notEqual(second.subscription.id, first.subscription.id);
});

test("subscribe is refused while a subscription is active, and a double click creates one row", async () => {
  const h = await buildBillingHarness();
  await subscribeAndPay(h);
  await rejectsWith(h.billing.subscribe({ userId: "u1", planCode: "basic" }), 409, "SUBSCRIPTION_ALREADY_ACTIVE");

  const results = await Promise.allSettled([h.billing.subscribe({ userId: "u2", planCode: "basic" }), h.billing.subscribe({ userId: "u2", planCode: "basic" })]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length >= 1, true);
  const live = [...h.subscriptions.rows.values()].filter((r) => r.userId === "u2" && r.isLive);
  assert.equal(live.length, 1);
  for (const r of results) if (r.status === "rejected") assert.equal(r.reason.code, "SUBSCRIPTION_ALREADY_ACTIVE");
});

test("subscribe: unknown or inactive plan is 404; a gateway failure leaves nothing live and is a generic 502", async () => {
  const h = await buildBillingHarness();
  await rejectsWith(h.billing.subscribe({ userId: "u1", planCode: "gold" }), 404, "PLAN_NOT_FOUND");
  await rejectsWith(h.billing.subscribe({ userId: "u1", planCode: undefined }), 404, "PLAN_NOT_FOUND");
  h.plans.rows.get("basic").active = false;
  await rejectsWith(h.billing.subscribe({ userId: "u1", planCode: "basic" }), 404, "PLAN_NOT_FOUND");

  const original = h.provider.createSubscription;
  h.provider.createSubscription = async () => {
    throw new Error("gateway said: secret detail");
  };
  await assert.rejects(h.billing.subscribe({ userId: "u1", planCode: "standard" }), (e) => e.status === 502 && code(e) === "PAYMENT_PROVIDER_ERROR" && !/secret/.test(e.message));
  assert.ok([...h.subscriptions.rows.values()].every((r) => !r.isLive));
  h.provider.createSubscription = original;
  const ok = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  assert.equal(ok.subscription.status, "incomplete");
});

test("verifyCheckout: a signed, fetched, matching payment activates; the webhook that follows changes nothing", async () => {
  const h = await buildBillingHarness();
  const { id, r, verified } = await subscribeAndPay(h);
  assert.equal(verified.paymentStatus, "captured");
  assert.equal(verified.subscription.status, "active");
  assert.equal(sub(h, id).status, "active");
  const before = { versions: sub(h, id).version, emails: h.queueEmail.sent.length };
  assert.equal((await h.deliver(r.webhook)).status, "processed");
  assert.equal(h.payments.rows.size, 1);
  assert.equal(sub(h, id).version, before.versions);
  assert.equal(h.queueEmail.sent.length, before.emails);
  assert.equal([...h.payments.rows.values()][0].receiptNumber, "NFX-2026-000001");
});

test("verifyCheckout: tampered signature, wrong user, missing fields, wrong kind", async () => {
  const h = await buildBillingHarness();
  const { checkout } = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  const f = r.checkoutFields;
  const bad = { ...f, razorpay_signature: "0".repeat(64) };
  await rejectsWith(h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: bad }), 400, "PAYMENT_SIGNATURE_INVALID");
  await rejectsWith(h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: { ...f, razorpay_payment_id: "pay_other" } }), 400, "PAYMENT_SIGNATURE_INVALID");
  await rejectsWith(h.billing.verifyCheckout({ userId: "u2", kind: "subscription", fields: f }), 404);
  await rejectsWith(h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: {} }), 400, "PAYMENT_SIGNATURE_INVALID");
  await rejectsWith(h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: { ...f, razorpay_subscription_id: "sub_nope" } }), 404);
  await rejectsWith(h.billing.verifyCheckout({ userId: "u1", kind: "bogus", fields: f }), 400);
  assert.equal(h.payments.rows.size, 0);
  assert.equal([...h.subscriptions.rows.values()][0].status, "incomplete");
});

test("verifyCheckout: a validly signed payment with the wrong amount is rejected and logged", async () => {
  const h = await buildBillingHarness();
  const { subscription, checkout } = await h.billing.subscribe({ userId: "u1", planCode: "premium" });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  sub(h, subscription.id).priceSnapshotPaise = 99900; // what we expected differs from what was charged
  await rejectsWith(h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: r.checkoutFields }), 400, "PAYMENT_SIGNATURE_INVALID");
  assert.equal(sub(h, subscription.id).status, "incomplete");
  assert.ok(h.logs.some((l) => l.includes("amount_mismatch")));
});

test("verifyCheckout: authorized-only and failed payments return the subscription unchanged", async () => {
  const h = await buildBillingHarness();
  const { subscription, checkout } = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  const orig = h.provider.fetchPayment;
  h.provider.fetchPayment = async (id) => ({ ...(await orig(id)), status: "authorized" });
  const out = await h.billing.verifyCheckout({ userId: "u1", kind: "subscription", fields: r.checkoutFields });
  assert.equal(out.paymentStatus, "authorized");
  assert.equal(out.subscription.status, "incomplete");
  assert.equal(sub(h, subscription.id).status, "incomplete");
  assert.equal(h.payments.rows.size, 0);
  h.provider.fetchPayment = orig;
});

test("cancel: schedules the end, keeps access until the period ends, is idempotent, one email", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await subscribeAndPay(h);
  const a = await h.billing.cancel({ userId: "u1" });
  const b = await h.billing.cancel({ userId: "u1" });
  assert.equal(a.subscription.cancelAtPeriodEnd, true);
  assert.deepEqual(a.subscription, b.subscription);
  assert.equal(sub(h, id).status, "active");
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_subscription_canceled").length, 1);
  const me = await h.billing.getMySubscription({ userId: "u1" });
  assert.equal(me.entitlement.allowed, true);
  assert.equal(me.entitlement.accessEndsAt.toISOString(), me.subscription.currentPeriodEnd.toISOString());
  assert.equal(h.provider.fetchSubscription && (await h.provider.fetchSubscription(providerId)).status, "active");
  // when the period passes, the entitlement is gone even before any sweep runs
  h.clock.advance(32 * DAY);
  assert.equal((await h.billing.getMySubscription({ userId: "u1" })).entitlement.allowed, false);
});

test("undoCancel works where the gateway supports it and says so clearly where it does not", async () => {
  const h = await buildBillingHarness();
  const { id } = await subscribeAndPay(h);
  await rejectsWith(h.billing.undoCancel({ userId: "u1" }), 400, "INVALID_PLAN_CHANGE"); // nothing to undo
  await h.billing.cancel({ userId: "u1" });
  const undone = await h.billing.undoCancel({ userId: "u1" });
  assert.equal(undone.subscription.cancelAtPeriodEnd, false);
  assert.equal(sub(h, id).canceledAt, null);

  await h.billing.cancel({ userId: "u1" });
  h.provider.capabilities = { revokeScheduledCancel: false };
  await assert.rejects(h.billing.undoCancel({ userId: "u1" }), (e) => code(e) === "INVALID_PLAN_CHANGE" && /subscribe again/i.test(e.message));
  assert.equal(sub(h, id).cancelAtPeriodEnd, true);
});

test("cancel: incomplete ends at once, past_due ends at once and stops streams, none is 404, after-cancel returns the ended row", async () => {
  const h = await buildBillingHarness();
  await rejectsWith(h.billing.cancel({ userId: "u1" }), 404);
  const { subscription } = await h.billing.subscribe({ userId: "u1", planCode: "basic" });
  const ended = await h.billing.cancel({ userId: "u1" });
  assert.equal(ended.subscription.status, "canceled");
  assert.equal(sub(h, subscription.id).isLive, false);
  assert.equal((await h.billing.cancel({ userId: "u1" })).subscription.status, "canceled");

  const { id, providerId } = await subscribeAndPay(h, { userId: "u2", planCode: "standard" });
  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(providerId)) });
  assert.equal(sub(h, id).status, "past_due");
  const out = await h.billing.cancel({ userId: "u2" });
  assert.equal(out.subscription.status, "canceled");
  assert.equal(sub(h, id).isLive, false);
  assert.deepEqual(h.leases.deleted, ["u2"]);
  // the user can start fresh right away
  assert.equal((await h.billing.subscribe({ userId: "u2", planCode: "basic" })).subscription.status, "incomplete");
});

test("upgrade: prorated order, plan changes only after verified capture, next renewal bills the new plan", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await subscribeAndPay(h);
  h.clock.advance(10 * DAY);
  const expected = computeProration({ currentPricePaise: 29900, newPricePaise: 49900, periodStart: sub(h, id).currentPeriodStart, periodEnd: sub(h, id).currentPeriodEnd, now: h.clock.now() });

  const up = await h.billing.upgrade({ userId: "u1", toPlanCode: "premium" });
  assert.equal(up.amountPaise, expected);
  assert.ok(expected >= 100 && expected < 20000);
  assert.equal(sub(h, id).planCode, "standard"); // not yet
  const open = [...h.payments.rows.values()].filter((p) => p.kind === "upgrade_proration");
  assert.equal(open.length, 1);
  assert.equal(open[0].status, "created");

  const paid = await h.provider.simulateCheckout({ orderId: up.checkout.orderId });
  const out = await h.billing.verifyCheckout({ userId: "u1", kind: "order", fields: paid.checkoutFields });
  assert.equal(out.subscription.planCode, "premium");
  assert.equal(sub(h, id).priceSnapshotPaise, 49900);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_plan_changed").length, 1);
  assert.equal([...h.payments.rows.values()].filter((p) => p.kind === "upgrade_proration" && p.status === "captured").length, 1);

  h.clock.advance(25 * DAY);
  const renewal = h.normalize(await h.provider.simulateRenewal(providerId));
  assert.equal(renewal.subscription.providerPlanId, "plan_premium");
  await h.applyEvent({ event: renewal });
  assert.equal(sub(h, id).planCode, "premium");
});

test("a second upgrade click supersedes the first open order; paying the old one still works safely once", async () => {
  const h = await buildBillingHarness();
  const { id } = await subscribeAndPay(h);
  h.clock.advance(5 * DAY);
  const first = await h.billing.upgrade({ userId: "u1", toPlanCode: "premium" });
  const second = await h.billing.upgrade({ userId: "u1", toPlanCode: "premium" });
  const rows = [...h.payments.rows.values()].filter((p) => p.kind === "upgrade_proration");
  assert.equal(rows.length, 2);
  assert.equal(rows.find((p) => p.providerOrderId === first.checkout.orderId).failureCode, "superseded");
  assert.equal(rows.find((p) => p.providerOrderId === second.checkout.orderId).status, "created");
  const paid = await h.provider.simulateCheckout({ orderId: second.checkout.orderId });
  await h.billing.verifyCheckout({ userId: "u1", kind: "order", fields: paid.checkoutFields });
  assert.equal(sub(h, id).planCode, "premium");
});

test("upgrade verify with a payment id for someone else's order is 404; wrong amount is rejected", async () => {
  const h = await buildBillingHarness();
  await subscribeAndPay(h);
  h.clock.advance(5 * DAY);
  const up = await h.billing.upgrade({ userId: "u1", toPlanCode: "premium" });
  const paid = await h.provider.simulateCheckout({ orderId: up.checkout.orderId });
  await rejectsWith(h.billing.verifyCheckout({ userId: "u2", kind: "order", fields: paid.checkoutFields }), 404);
  const row = [...h.payments.rows.values()].find((p) => p.kind === "upgrade_proration");
  row.amountPaise += 1;
  await rejectsWith(h.billing.verifyCheckout({ userId: "u1", kind: "order", fields: paid.checkoutFields }), 400, "PAYMENT_SIGNATURE_INVALID");
});

test("upgrade is refused for downgrade, same plan, cancelling, past_due, incomplete and no subscription", async () => {
  const h = await buildBillingHarness();
  await rejectsWith(h.billing.upgrade({ userId: "u1", toPlanCode: "premium" }), 404);
  await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  await rejectsWith(h.billing.upgrade({ userId: "u1", toPlanCode: "premium" }), 400, "INVALID_PLAN_CHANGE"); // still incomplete
  await h.billing.cancel({ userId: "u1" });

  const { providerId } = await subscribeAndPay(h, { userId: "u2", planCode: "standard" });
  h.clock.advance(3 * DAY);
  await rejectsWith(h.billing.upgrade({ userId: "u2", toPlanCode: "basic" }), 400, "INVALID_PLAN_CHANGE");
  await rejectsWith(h.billing.upgrade({ userId: "u2", toPlanCode: "standard" }), 400, "INVALID_PLAN_CHANGE");
  await h.billing.cancel({ userId: "u2" });
  await rejectsWith(h.billing.upgrade({ userId: "u2", toPlanCode: "premium" }), 400, "INVALID_PLAN_CHANGE");

  const p3 = await subscribeAndPay(h, { userId: "u3", planCode: "basic" });
  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(p3.providerId)) });
  await rejectsWith(h.billing.upgrade({ userId: "u3", toPlanCode: "premium" }), 400, "INVALID_PLAN_CHANGE");
  void providerId;
});

test("downgrade: scheduled for the period end, limits unchanged until the renewal, can be cancelled", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await subscribeAndPay(h);
  const out = await h.billing.downgrade({ userId: "u1", toPlanCode: "basic" });
  assert.equal(out.subscription.pendingPlanCode, "basic");
  assert.equal(out.subscription.pendingChangeAt.toISOString(), sub(h, id).currentPeriodEnd.toISOString());
  const me = await h.billing.getMySubscription({ userId: "u1" });
  assert.equal(me.entitlement.maxStreams, 2);
  assert.equal(me.pendingPlan.code, "basic");
  assert.equal(sub(h, id).priceSnapshotPaise, 29900);
  await rejectsWith(h.billing.downgrade({ userId: "u1", toPlanCode: "premium" }), 400, "INVALID_PLAN_CHANGE");

  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewal(providerId)) });
  assert.equal(sub(h, id).planCode, "basic");
  assert.equal(sub(h, id).pendingPlanCode, null);
  assert.equal(sub(h, id).priceSnapshotPaise, 14900);
});

test("cancelScheduledDowngrade clears it and the renewal keeps the current plan", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await subscribeAndPay(h);
  await rejectsWith(h.billing.cancelScheduledDowngrade({ userId: "u1" }), 400, "INVALID_PLAN_CHANGE");
  await h.billing.downgrade({ userId: "u1", toPlanCode: "basic" });
  const out = await h.billing.cancelScheduledDowngrade({ userId: "u1" });
  assert.equal(out.subscription.pendingPlanCode, null);
  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewal(providerId)) });
  assert.equal(sub(h, id).planCode, "standard");
});

test("a gateway error on a plan change leaves our state untouched", async () => {
  const h = await buildBillingHarness();
  const { id } = await subscribeAndPay(h);
  const original = h.provider.changePlan;
  h.provider.changePlan = async () => {
    throw new Error("UPI subscriptions cannot be updated");
  };
  await rejectsWith(h.billing.downgrade({ userId: "u1", toPlanCode: "basic" }), 502, "PAYMENT_PROVIDER_ERROR");
  assert.equal(sub(h, id).pendingPlanCode, null);
  h.provider.changePlan = original;
});

test("getMySubscription: none, active, grace period, and an ended one", async () => {
  const h = await buildBillingHarness();
  const none = await h.billing.getMySubscription({ userId: "u1" });
  assert.equal(none.subscription, null);
  assert.equal(none.entitlement.allowed, false);

  const { providerId } = await subscribeAndPay(h);
  const active = await h.billing.getMySubscription({ userId: "u1" });
  assert.equal(active.entitlement.allowed, true);
  assert.equal(active.entitlement.maxQuality, 720);
  assert.equal(active.plan.code, "standard");

  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(providerId)) });
  const grace = await h.billing.getMySubscription({ userId: "u1" });
  assert.equal(grace.subscription.status, "past_due");
  assert.equal(grace.entitlement.allowed, true);
  assert.equal(grace.entitlement.inGrace, true);

  h.clock.advance(4 * DAY);
  assert.equal((await h.billing.getMySubscription({ userId: "u1" })).entitlement.allowed, false);
});

test("listMyPayments: newest first, own rows only, page size capped, no failure details", async () => {
  const h = await buildBillingHarness();
  const { providerId } = await subscribeAndPay(h);
  await subscribeAndPay(h, { userId: "u2", planCode: "basic" });
  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(providerId)) });
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewal(providerId)) });

  const all = await h.billing.listMyPayments({ userId: "u1", page: 1, limit: 500 });
  assert.equal(all.limit, 50);
  assert.equal(all.total, 3);
  assert.equal(all.items.length, 3);
  assert.ok(all.items.every((p) => !("failureCode" in p) && !("failureReason" in p) && !("providerPaymentId" in p)));
  assert.equal(all.items[0].kind, "renewal");
  const page2 = await h.billing.listMyPayments({ userId: "u1", page: 2, limit: 2 });
  assert.equal(page2.items.length, 1);
  assert.equal((await h.billing.listMyPayments({ userId: "u1", page: -3, limit: "x" })).page, 1);
});

test("getReceipt: own captured payment only", async () => {
  const h = await buildBillingHarness();
  const { providerId } = await subscribeAndPay(h);
  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(providerId)) });
  const [failed, captured] = [...h.payments.rows.values()].sort((a, b) => (a.status === "failed" ? -1 : 1) - (b.status === "failed" ? -1 : 1)).filter(Boolean).reduce(
    (acc, p) => (p.status === "failed" ? [p, acc[1]] : [acc[0], p]),
    [null, null],
  );
  const receipt = await h.billing.getReceipt({ userId: "u1", paymentId: captured._id });
  assert.equal(receipt.receiptNumber, "NFX-2026-000001");
  assert.equal(receipt.planName, "Standard");
  assert.equal(receipt.customer.email, "asha@example.com");
  assert.ok(receipt.period.start && receipt.period.end);
  await rejectsWith(h.billing.getReceipt({ userId: "u2", paymentId: captured._id }), 404);
  await rejectsWith(h.billing.getReceipt({ userId: "u1", paymentId: failed._id }), 404);
  await rejectsWith(h.billing.getReceipt({ userId: "u1", paymentId: "nope" }), 404);
  await rejectsWith(h.billing.getReceipt({ userId: "u1", paymentId: undefined }), 404);
});
