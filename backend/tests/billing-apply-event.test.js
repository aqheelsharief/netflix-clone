import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";

const DAY = 24 * 60 * 60 * 1000;

// A normalized event written by hand (what providers produce), for cases the simulator does not cover.
const ev = (h, id, overrides = {}) => ({
  eventId: id,
  type: "payment.captured",
  createdAt: h.clock.now(),
  providerSubscriptionId: null,
  notes: {},
  payment: null,
  subscription: null,
  refund: null,
  ...overrides,
});
const pay = (id, extra = {}) => ({
  providerPaymentId: id, providerOrderId: null, providerInvoiceId: null, amountPaise: 29900, currency: "INR",
  status: "captured", method: "card", failureCode: null, failureReason: null, capturedAt: new Date("2026-03-01T10:00:00Z"), ...extra,
});

const activate = async (h, opts) => {
  const s = await h.startSubscription(opts);
  const r = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId });
  await h.applyEvent({ event: h.normalize(r.webhook) });
  return { ...s, checkout: r };
};
const sub = (h, id) => h.subscriptions.rows.get(id);

test("activation: subscription goes active with the gateway period, one payment, one receipt, one email", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const row = sub(h, s.id);
  assert.equal(row.status, "active");
  assert.equal(row.isLive, true);
  assert.equal(row.currentPeriodStart.toISOString(), "2026-03-01T10:00:00.000Z");
  assert.equal(row.currentPeriodEnd.toISOString(), "2026-04-01T10:00:00.000Z");
  assert.equal(row.version, 2); // providerSubscriptionId write + the activation
  assert.equal(h.payments.rows.size, 1);
  const p = [...h.payments.rows.values()][0];
  assert.equal(p.kind, "initial");
  assert.equal(p.status, "captured");
  assert.equal(p.receiptNumber, "NFX-2026-000001");
  assert.equal(h.queueEmail.sent.length, 1);
  assert.equal(h.queueEmail.sent[0].template, "billing_subscription_started");
  assert.equal(h.queueEmail.sent[0].to, "asha@example.com");
});

test("the same event applied twice changes nothing: one payment, one receipt, one email per template", async () => {
  const h = await buildBillingHarness();
  const s = await h.startSubscription();
  const r = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId });
  const event = h.normalize(r.webhook);
  await h.applyEvent({ event });
  const versionAfterFirst = sub(h, s.id).version;
  await h.applyEvent({ event });
  await h.applyEvent({ event });
  assert.equal(h.payments.rows.size, 1);
  assert.equal(sub(h, s.id).version, versionAfterFirst);
  assert.equal(h.counters.seqs.get("receipt:2026"), 1);
  assert.equal(h.queueEmail.sent.length, 1);
});

test("webhook then verify, and verify then webhook, end in the same state", async () => {
  const run = async (order) => {
    const h = await buildBillingHarness();
    const s = await h.startSubscription();
    const r = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId });
    const webhook = h.normalize(r.webhook);
    const verify = ev(h, `verify:${r.payment.providerPaymentId}`, {
      type: "payment.captured",
      providerSubscriptionId: s.providerSubscriptionId,
      payment: r.payment,
    });
    for (const which of order) await h.applyEvent({ event: which === "webhook" ? webhook : verify, source: which });
    const row = sub(h, s.id);
    return {
      status: row.status,
      planCode: row.planCode,
      payments: h.payments.rows.size,
      receipts: [...h.payments.rows.values()].map((p) => p.receiptNumber),
      emails: h.queueEmail.sent.map((m) => m.template),
    };
  };
  const a = await run(["webhook", "verify"]);
  const b = await run(["verify", "webhook"]);
  assert.deepEqual(a, b);
  assert.equal(a.status, "active");
  assert.equal(a.payments, 1);
  assert.deepEqual(a.receipts, ["NFX-2026-000001"]);
  assert.deepEqual(a.emails, ["billing_subscription_started"]);
});

test("out-of-order events: an older renewal never undoes a newer failure", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  h.clock.advance(31 * DAY);
  const renewal = h.normalize(await h.provider.simulateRenewal(s.providerSubscriptionId)); // created first
  h.clock.advance(60 * 60 * 1000);
  const failure = h.normalize(await h.provider.simulateRenewalFailure(s.providerSubscriptionId)); // created later
  await h.applyEvent({ event: failure });
  assert.equal(sub(h, s.id).status, "past_due");
  const periodEnd = sub(h, s.id).currentPeriodEnd.toISOString();
  await h.applyEvent({ event: renewal });
  assert.equal(sub(h, s.id).status, "past_due");
  assert.equal(sub(h, s.id).currentPeriodEnd.toISOString(), periodEnd);
  // the late renewal payment is still recorded as a payment row
  assert.equal(h.payments.rows.size, 3);
});

test("renewal after a failure brings the subscription back and queues one success email", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  h.clock.advance(31 * DAY);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(s.providerSubscriptionId)) });
  assert.equal(sub(h, s.id).status, "past_due");
  h.clock.advance(60 * 60 * 1000);
  const renewal = h.normalize(await h.provider.simulateRenewal(s.providerSubscriptionId));
  await h.applyEvent({ event: renewal });
  await h.applyEvent({ event: renewal });
  assert.equal(sub(h, s.id).status, "active");
  assert.equal(sub(h, s.id).pastDueSince, null);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_payment_success").length, 1);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_payment_failed").length, 1);
});

test("two concurrent events on one subscription: one write wins, the other re-reads, no lost update", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const f1 = h.normalize(await h.provider.simulateRenewalFailure(s.providerSubscriptionId));
  const f2 = h.normalize(await h.provider.simulateRenewalFailure(s.providerSubscriptionId));
  const before = { ...h.subscriptions.stats };
  const versionBefore = sub(h, s.id).version;
  await Promise.all([h.applyEvent({ event: f1 }), h.applyEvent({ event: f2 })]);
  assert.equal(sub(h, s.id).status, "past_due");
  assert.equal(h.subscriptions.stats.writes - before.writes, 1);
  assert.equal(h.subscriptions.stats.conflicts - before.conflicts, 1);
  assert.equal(sub(h, s.id).version, versionBefore + 1); // exactly one real change
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_payment_failed").length, 2); // two different payments
});

test("two workers applying the same activation concurrently: one receipt, one email", async () => {
  const h = await buildBillingHarness();
  const s = await h.startSubscription();
  const r = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId });
  const event = h.normalize(r.webhook);
  await Promise.all([h.applyEvent({ event }), h.applyEvent({ event })]);
  assert.equal(h.payments.rows.size, 1);
  const receipts = [...h.payments.rows.values()].map((p) => p.receiptNumber).filter(Boolean);
  assert.equal(receipts.length, 1);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_subscription_started").length, 1);
  assert.equal(sub(h, s.id).status, "active");
});

test("a late event on an ended subscription only records the payment row and never revives it", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  await h.applyEvent({ event: h.normalize(await h.provider.simulateCancel(s.providerSubscriptionId)) });
  assert.equal(sub(h, s.id).status, "canceled");
  assert.equal(sub(h, s.id).isLive, false);
  const snapshot = { ...sub(h, s.id) };
  await h.applyEvent({
    event: ev(h, "late1", { type: "subscription.charged", providerSubscriptionId: s.providerSubscriptionId, payment: pay("pay_late"), subscription: { status: "active", currentStart: new Date("2026-04-01T00:00:00Z"), currentEnd: new Date("2026-05-01T00:00:00Z"), providerPlanId: "plan_standard", paidCount: 2 } }),
  });
  assert.deepEqual(sub(h, s.id), snapshot);
  assert.ok(h.payments.rows.size >= 2);
});

test("cancel from the gateway side revokes streams and emails once", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const event = h.normalize(await h.provider.simulateCancel(s.providerSubscriptionId));
  await h.applyEvent({ event });
  await h.applyEvent({ event });
  assert.deepEqual(h.leases.deleted, ["u1"]);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_subscription_canceled").length, 1);
});

test("unknown subscription: an old event is ignored, a fresh one throws so it is retried", async () => {
  const h = await buildBillingHarness();
  const old = ev(h, "old", { type: "subscription.halted", providerSubscriptionId: "sub_nope", createdAt: new Date(h.clock.now().getTime() - 3 * 60 * 1000) });
  assert.deepEqual(await h.applyEvent({ event: old }), { ignored: "subscription_unknown" });
  const fresh = ev(h, "fresh", { type: "subscription.halted", providerSubscriptionId: "sub_nope" });
  await assert.rejects(() => h.applyEvent({ event: fresh }));
});

test("a payment never moves backward in status", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const id = [...h.payments.rows.values()][0].providerPaymentId;
  for (const status of ["failed", "authorized", "created"]) {
    await h.applyEvent({ event: ev(h, `back_${status}`, { type: "payment.failed", providerSubscriptionId: s.providerSubscriptionId, createdAt: new Date(h.clock.now().getTime() - 1000), payment: pay(id, { status }) }) });
  }
  assert.equal([...h.payments.rows.values()][0].status, "captured");
});

test("upgrade: the stand-alone captured order payment swaps the plan, snapshots the price, one receipt and email", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const order = await h.provider.createOrder({ amountPaise: 12000, receipt: "r1", notes: { kind: "upgrade", appSubscriptionId: s.id, toPlanCode: "premium" } });
  // what billingService.upgrade (5b) stores before the user pays
  await h.payments.insert({ userId: "u1", subscriptionId: s.id, kind: "upgrade_proration", planCode: "premium", amountPaise: 12000, currency: "INR", status: "created", provider: "simulated", providerOrderId: order.providerOrderId });
  const r = await h.provider.simulateCheckout({ orderId: order.providerOrderId });
  const event = h.normalize(r.webhook);
  assert.equal(event.providerSubscriptionId, null); // stand-alone: found through the order / notes
  await h.applyEvent({ event });
  await h.applyEvent({ event });
  assert.equal(sub(h, s.id).planCode, "premium");
  assert.equal(sub(h, s.id).priceSnapshotPaise, 49900);
  assert.equal(h.payments.rows.size, 2); // the activation payment + the (claimed) upgrade row
  const up = [...h.payments.rows.values()].find((p) => p.kind === "upgrade_proration");
  assert.equal(up.status, "captured");
  assert.equal(up.providerPaymentId, r.payment.providerPaymentId);
  assert.ok(up.receiptNumber);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_plan_changed").length, 1);
});

test("a failed upgrade payment changes nothing on the subscription", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const order = await h.provider.createOrder({ amountPaise: 12000, receipt: "r2", notes: { kind: "upgrade", appSubscriptionId: s.id, toPlanCode: "premium" } });
  const r = await h.provider.simulateCheckout({ orderId: order.providerOrderId, outcome: "failure" });
  const version = sub(h, s.id).version;
  await h.applyEvent({ event: h.normalize(r.webhook) });
  assert.equal(sub(h, s.id).planCode, "standard");
  assert.equal(sub(h, s.id).status, "active");
  assert.equal(sub(h, s.id).version, version);
});

test("convergence: a renewal carrying another plan id moves the local plan and price", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  h.clock.advance(31 * DAY);
  await h.provider.changePlan(s.providerSubscriptionId, { providerPlanId: "plan_basic", atCycleEnd: true });
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewal(s.providerSubscriptionId)) });
  assert.equal(sub(h, s.id).planCode, "basic");
  assert.equal(sub(h, s.id).priceSnapshotPaise, 14900);
});

test("a full refund marks the payment refunded and leaves the subscription alone (D23)", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const p = [...h.payments.rows.values()][0];
  const version = sub(h, s.id).version;
  await h.applyEvent({ event: ev(h, "ref1", { type: "refund.processed", providerSubscriptionId: s.providerSubscriptionId, refund: { providerRefundId: "rfnd_1", providerPaymentId: p.providerPaymentId, amountPaise: p.amountPaise } }) });
  assert.equal(p.status, "refunded");
  assert.equal(p.refundedPaise, p.amountPaise);
  assert.equal(sub(h, s.id).version, version);
  assert.equal(sub(h, s.id).status, "active");
});

test("a partial refund records the amount without changing the payment status", async () => {
  const h = await buildBillingHarness();
  const s = await activate(h);
  const p = [...h.payments.rows.values()][0];
  await h.applyEvent({ event: ev(h, "ref2", { type: "refund.processed", providerSubscriptionId: s.providerSubscriptionId, refund: { providerRefundId: "rfnd_2", providerPaymentId: p.providerPaymentId, amountPaise: 5000 } }) });
  assert.equal(p.refundedPaise, 5000);
  assert.equal(p.status, "captured");
});

test("emails are skipped (not fatal) when the user has no address", async () => {
  const h = await buildBillingHarness();
  const s = await h.startSubscription({ userId: "ghost" });
  const r = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId });
  await h.applyEvent({ event: h.normalize(r.webhook) });
  assert.equal(sub(h, s.id).status, "active");
  assert.equal(h.queueEmail.sent.length, 0);
});

test("applyEvent rejects garbage input", async () => {
  const h = await buildBillingHarness();
  await assert.rejects(() => h.applyEvent({ event: null }), TypeError);
  await assert.rejects(() => h.applyEvent({ event: {} }), TypeError);
});
