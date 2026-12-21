import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";
import { diffSubscription, createReconciliation } from "../services/billing/reconciliation.js";

const DAY = 24 * 60 * 60 * 1000;
const sub = (h, id) => h.subscriptions.rows.get(id);

// Pays in the fake checkout but delivers NOTHING: no webhook, no verify call. Returns the lost webhook too.
const payLost = async (h, { userId = "u1", planCode = "standard" } = {}) => {
  const { subscription, checkout } = await h.billing.subscribe({ userId, planCode });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  return { id: subscription.id, providerId: checkout.subscriptionId, r };
};
// Pays and verifies: an ordinary active subscription.
const payOk = async (h, opts) => {
  const x = await payLost(h, opts);
  await h.billing.verifyCheckout({ userId: opts?.userId ?? "u1", kind: "subscription", fields: x.r.checkoutFields });
  return x;
};
const kinds = (report) => report.fixed.map((f) => f.kind).sort();

// ---------- pure diff ----------
const NOW = new Date("2026-03-10T00:00:00Z");
const rsub = (o = {}) => ({ status: "active", currentStart: new Date("2026-03-01T00:00:00Z"), currentEnd: new Date("2026-04-01T00:00:00Z"), providerPlanId: "plan_standard", paidCount: 1, hasScheduledChanges: false, ...o });
const lsub = (o = {}) => ({ _id: "s1", status: "active", isLive: true, planCode: "standard", pendingPlanCode: null, cancelAtPeriodEnd: false, currentPeriodEnd: new Date("2026-04-01T00:00:00Z"), ...o });
const rpay = (id, o = {}) => ({ providerPaymentId: id, amountPaise: 29900, status: "captured", capturedAt: new Date("2026-03-01T00:00:00Z"), ...o });
const lpay = (id, o = {}) => ({ providerPaymentId: id, amountPaise: 29900, status: "captured", kind: "initial", ...o });
const diff = (o) => diffSubscription({ plansByProviderId: { plan_standard: "standard", plan_premium: "premium" }, now: NOW, ...o });

test("diff: nothing to report when both sides agree", () => {
  assert.deepEqual(diff({ local: lsub(), localPayments: [lpay("p1")], remote: rsub(), remotePayments: [rpay("p1")] }), []);
});

test("diff: remote not found -> provider_unknown only", () => {
  assert.deepEqual(diff({ local: lsub(), remote: null }).map((f) => f.kind), ["provider_unknown"]);
});

test("diff: each finding type from fake local and remote data", () => {
  const k = (o) => diff(o).map((f) => f.kind).sort();
  assert.deepEqual(k({ local: lsub({ status: "incomplete" }), remote: rsub(), remotePayments: [rpay("p1")] }), ["missed_activation"]);
  assert.deepEqual(k({ local: lsub(), localPayments: [], remote: rsub(), remotePayments: [rpay("p1")] }), ["missed_payment"]);
  assert.deepEqual(k({ local: lsub(), localPayments: [lpay("p1", { status: "authorized" })], remote: rsub(), remotePayments: [rpay("p1")] }), ["missed_payment"]);
  assert.deepEqual(k({ local: lsub(), localPayments: [lpay("p1")], remote: rsub({ paidCount: 2, currentEnd: new Date("2026-05-01T00:00:00Z") }), remotePayments: [rpay("p1"), rpay("p2")] }), ["missed_charge"]);
  assert.deepEqual(k({ local: lsub(), localPayments: [lpay("p1")], remote: rsub({ status: "pending" }), remotePayments: [rpay("p1"), rpay("p2", { status: "failed" })] }), ["missed_failure"]);
  assert.deepEqual(k({ local: lsub(), localPayments: [lpay("p1")], remote: rsub({ status: "cancelled" }), remotePayments: [rpay("p1")] }), ["missed_end"]);
  assert.deepEqual(k({ local: lsub(), localPayments: [lpay("p1")], remote: rsub({ providerPlanId: "plan_premium" }), remotePayments: [rpay("p1")] }), ["plan_mismatch"]);
  assert.deepEqual(k({ local: lsub(), localPayments: [lpay("p1", { amountPaise: 1 })], remote: rsub(), remotePayments: [rpay("p1")] }), ["amount_mismatch"]);
});

test("diff: things that look odd but are expected produce no finding", () => {
  // our own scheduled cancel, a queued plan change, a downgrade already explained by pendingPlanCode, halted vs past_due
  assert.deepEqual(diff({ local: lsub({ cancelAtPeriodEnd: true }), localPayments: [lpay("p1")], remote: rsub({ status: "cancelled" }), remotePayments: [rpay("p1")] }), []);
  assert.deepEqual(diff({ local: lsub(), localPayments: [lpay("p1")], remote: rsub({ providerPlanId: "plan_premium", hasScheduledChanges: true }), remotePayments: [rpay("p1")] }), []);
  assert.deepEqual(diff({ local: lsub({ pendingPlanCode: "premium" }), localPayments: [lpay("p1")], remote: rsub({ providerPlanId: "plan_premium" }), remotePayments: [rpay("p1")] }), []);
  assert.deepEqual(diff({ local: lsub({ status: "past_due" }), localPayments: [lpay("p1")], remote: rsub({ status: "halted" }), remotePayments: [rpay("p1")] }), []);
});

test("diff: an ended local subscription is only checked for payments, never revived", () => {
  const f = diff({ local: lsub({ status: "canceled", isLive: false }), localPayments: [], remote: rsub({ status: "active", paidCount: 3, currentEnd: new Date("2026-06-01T00:00:00Z") }), remotePayments: [rpay("p1")] });
  assert.deepEqual(f.map((x) => x.kind), ["missed_payment"]);
});

// ---------- runner ----------
test("lost activation webhook: reconcile activates once, and the webhook arriving later changes nothing", async () => {
  const h = await buildBillingHarness();
  const { id, r } = await payLost(h);
  assert.equal(sub(h, id).status, "incomplete");
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(kinds(report), ["missed_activation"]);
  assert.equal(report.checked, 1);
  assert.equal(sub(h, id).status, "active");
  assert.equal(h.payments.rows.size, 1);
  assert.equal([...h.payments.rows.values()][0].receiptNumber, "NFX-2026-000001");
  assert.equal(h.queueEmail.sent.length, 1);
  assert.ok(sub(h, id).lastReconciledAt);

  assert.equal((await h.deliver(r.webhook)).status, "processed");
  assert.equal(h.payments.rows.size, 1);
  assert.equal(h.queueEmail.sent.length, 1);
  assert.equal(h.counters.seqs.get("receipt:2026"), 1);

  const again = await h.reconciliation.runOnce(); // nothing left to fix
  assert.deepEqual(again.fixed, []);
});

test("lost renewal webhook: reconcile moves the period, one payment, one receipt, one email", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await payOk(h);
  h.clock.advance(31 * DAY);
  const lost = await h.provider.simulateRenewal(providerId);
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(kinds(report), ["missed_charge"]);
  assert.equal(sub(h, id).currentPeriodStart.toISOString(), "2026-04-01T10:00:00.000Z");
  assert.equal(h.payments.rows.size, 2);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_payment_success").length, 1);
  await h.deliver(lost);
  assert.equal(h.payments.rows.size, 2);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_payment_success").length, 1);
});

test("lost renewal failure: a retrying gateway (pending) turns the subscription past_due", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await payOk(h);
  h.clock.advance(31 * DAY);
  await h.provider.simulateRenewalFailure(providerId);
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(kinds(report), ["missed_failure"]);
  assert.equal(sub(h, id).status, "past_due");
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_payment_failed").length, 1);
});

test("an OLD failed payment on a healthy subscription is recorded but never flips it to past_due", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await payOk(h);
  h.clock.advance(31 * DAY);
  await h.provider.simulateRenewalFailure(providerId);
  h.clock.advance(60 * 60 * 1000);
  await h.provider.simulateRenewal(providerId); // retry succeeded, nobody told us
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(kinds(report), ["missed_charge", "missed_failure"]);
  assert.equal(sub(h, id).status, "active");
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_payment_failed").length, 0);
  assert.equal([...h.payments.rows.values()].filter((p) => p.status === "failed").length, 1);
});

test("lost cancel and lost halt", async () => {
  const h = await buildBillingHarness();
  const a = await payOk(h, { userId: "u1" });
  const b = await payOk(h, { userId: "u2", planCode: "basic" });
  await h.provider.simulateCancel(a.providerId);
  await h.provider.simulateHalt(b.providerId);
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(kinds(report), ["missed_end", "missed_end"]);
  assert.equal(sub(h, a.id).status, "canceled");
  assert.deepEqual(h.leases.deleted, ["u1"]);
  assert.equal(sub(h, b.id).status, "past_due"); // halted keeps the grace period (doc 1)
});

test("our own scheduled cancel is not a finding", async () => {
  const h = await buildBillingHarness();
  await payOk(h);
  await h.billing.cancel({ userId: "u1" });
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(report.fixed, []);
  assert.deepEqual(report.flagged, []);
});

test("a missing payment row is rebuilt with its receipt", async () => {
  const h = await buildBillingHarness();
  await payOk(h);
  h.payments.rows.clear();
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(kinds(report), ["missed_payment"]);
  assert.equal(h.payments.rows.size, 1);
  assert.ok([...h.payments.rows.values()][0].receiptNumber);
});

test("plan mismatch: local wins, the gateway is told, and the next run is quiet", async () => {
  const h = await buildBillingHarness();
  const { id, providerId } = await payOk(h);
  h.provider.forceDrift(providerId, { planId: "plan_premium" });
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(kinds(report), ["plan_mismatch"]);
  assert.equal(sub(h, id).planCode, "standard");
  assert.ok(h.logs.some((l) => l.includes("plan_mismatch")));
  assert.deepEqual((await h.reconciliation.runOnce()).fixed, []);
});

test("amount mismatch and unknown-to-gateway are flagged and nothing is edited", async () => {
  const h = await buildBillingHarness();
  const a = await payOk(h, { userId: "u1" });
  const b = await payOk(h, { userId: "u2", planCode: "basic" });
  const pa = [...h.payments.rows.values()].find((p) => String(p.subscriptionId) === String(a.id));
  pa.amountPaise = 12345;
  h.provider.forceDrift(b.providerId, {}); // still known
  const unknownSub = await h.subscriptions.insert({ userId: "u3", planCode: "basic", priceSnapshotPaise: 14900, status: "active", isLive: true, provider: "simulated", providerSubscriptionId: "sub_ghost", currentPeriodEnd: new Date("2026-04-01T00:00:00Z"), createdAt: h.clock.now() });
  const report = await h.reconciliation.runOnce();
  assert.deepEqual(report.flagged.map((f) => f.kind).sort(), ["amount_mismatch", "provider_unknown"]);
  assert.deepEqual(report.fixed, []);
  assert.equal(pa.amountPaise, 12345);
  assert.equal(sub(h, unknownSub._id).status, "active");
});

test("5 provider errors in a row abort the run; one isolated error is skipped", async () => {
  const h = await buildBillingHarness();
  for (let i = 1; i <= 7; i += 1) await payOk(h, { userId: `x${i}`, planCode: "basic" });
  const original = h.provider.fetchSubscription;
  let calls = 0;
  h.provider.fetchSubscription = async (id) => {
    calls += 1;
    if (calls === 1) throw new Error("timeout");
    return original(id);
  };
  const one = await h.reconciliation.runOnce();
  assert.equal(one.aborted, false);
  assert.equal(one.errors, 1);
  assert.equal(one.checked, 6);

  h.provider.fetchSubscription = async () => {
    throw new Error("gateway down");
  };
  for (const row of h.subscriptions.rows.values()) row.lastReconciledAt = undefined;
  const down = await h.reconciliation.runOnce();
  assert.equal(down.aborted, true);
  assert.equal(down.errors, 5);
  assert.equal(down.checked, 0);
  h.provider.fetchSubscription = original;
});

test("an overlapping run is refused", async () => {
  const h = await buildBillingHarness();
  await payOk(h);
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const slow = createReconciliation({ plans: { findByCode: h.plans.findByCode, listAll: async () => [] }, subscriptions: h.subscriptions, payments: h.payments, provider: h.provider, applyEvent: h.applyEvent, now: h.clock.now, sleep: () => gate, log: { log() {}, warn() {}, error() {} } });
  const first = slow.runOnce();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await slow.runOnce(), "already_running");
  release();
  assert.equal((await first).checked, 1);
  assert.equal(typeof (await slow.runOnce()), "object"); // free again afterwards
});

test("recently updated subscriptions are skipped; every examined one gets lastReconciledAt", async () => {
  const h = await buildBillingHarness();
  const a = await payOk(h, { userId: "u1" });
  const b = await payOk(h, { userId: "u2", planCode: "basic" });
  sub(h, a.id).updatedAt = new Date(h.clock.now().getTime() - 30_000);
  const report = await h.reconciliation.runOnce();
  assert.equal(report.checked, 1);
  assert.ok(!sub(h, a.id).lastReconciledAt);
  assert.ok(sub(h, b.id).lastReconciledAt);
  assert.ok(h.logs.every((l) => !l.includes("rawBody")));
});

test("oldest-reconciled first and capped by the run limit", async () => {
  const h = await buildBillingHarness();
  const ids = [];
  for (let i = 1; i <= 3; i += 1) ids.push((await payOk(h, { userId: `y${i}`, planCode: "basic" })).id);
  sub(h, ids[0]).lastReconciledAt = new Date("2026-03-01T10:00:00Z");
  sub(h, ids[1]).lastReconciledAt = new Date("2026-02-01T10:00:00Z");
  h.clock.advance(60_000);
  const report = await h.reconciliation.runOnce({ limit: 2 });
  assert.equal(report.checked, 2);
  assert.ok(sub(h, ids[2]).lastReconciledAt.getTime() > new Date("2026-03-01T10:00:00Z").getTime()); // never-reconciled went first
  assert.ok(sub(h, ids[1]).lastReconciledAt.getTime() > new Date("2026-03-01T10:00:00Z").getTime());
  assert.equal(sub(h, ids[0]).lastReconciledAt.toISOString(), "2026-03-01T10:00:00.000Z"); // cut off by the limit
});
