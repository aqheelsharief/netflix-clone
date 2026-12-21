import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
process.env.STREAM_TOKEN_SECRET = "t".repeat(40);

const { buildBillingHarness } = await import("./helpers/billingFakes.js");
const { createSimulatedProvider } = await import("../services/billing/providers/simulatedProvider.js");
const { createSimulatedRestore } = await import("../services/billing/providers/simulatedRestore.js");
const { createContainer } = await import("../services/billing/container.js");

// "Restart": a brand-new, empty simulated gateway wired to the same database fakes.
const restart = async () => {
  const h = await buildBillingHarness();
  const planLookup = {
    findByCode: (c) => h.plans.findByCode(c),
    listAll: async () => [...h.plans.rows.values()],
    findByProviderPlanId: async (id) => [...h.plans.rows.values()].find((p) => p.razorpayPlanId === id) ?? null,
  };
  const s = await h.startSubscription({ userId: "u1", planCode: "standard" });
  const paid = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId, outcome: "success" });
  await h.deliver(paid.webhook);
  const fresh = createSimulatedProvider({ secret: "harness_secret", now: h.clock.now });
  let restores = 0;
  const restore = createSimulatedRestore({ subscriptions: h.subscriptions, plans: planLookup, payments: h.payments });
  fresh.setRestore(async (id) => (restores += 1, restore(id)));
  return { h, s, fresh, planLookup, restores: () => restores };
};

test("after a restart: reads stay 'unknown', but an action rebuilds the subscription from the database", async () => {
  const { h, s, fresh } = await restart();
  assert.equal(await fresh.fetchSubscription(s.providerSubscriptionId), null, "read-only calls do not restore");
  const snap = await fresh.cancelSubscription(s.providerSubscriptionId, { atCycleEnd: true });
  assert.ok(snap, "cancel works after a restart");
  const known = await fresh.fetchSubscription(s.providerSubscriptionId);
  assert.equal(known.status, "active");
  const local = [...h.subscriptions.rows.values()][0];
  assert.equal(new Date(known.currentEnd ?? known.currentPeriodEnd ?? local.currentPeriodEnd).getTime() > 0, true);
});

test("after a restart: renewal, failure, halt and cancel webhooks are produced and apply cleanly", async () => {
  const { h, s, fresh } = await restart();
  const before = { ...[...h.subscriptions.rows.values()][0] };
  const renewal = await fresh.simulateRenewal(s.providerSubscriptionId);
  await h.deliver(renewal);
  const after = h.subscriptions.rows.get(before._id);
  assert.ok(new Date(after.currentPeriodEnd) > new Date(before.currentPeriodEnd), "period moved forward");
  const payments = await h.payments.listBySubscription(before._id);
  assert.equal(payments.filter((p) => p.status === "captured").length, 2);

  await h.deliver(await fresh.simulateRenewalFailure(s.providerSubscriptionId));
  assert.equal(h.subscriptions.rows.get(before._id).status, "past_due");
  await h.deliver(await fresh.simulateCancel(s.providerSubscriptionId));
  assert.equal(h.subscriptions.rows.get(before._id).status, "canceled");
});

test("restored paidCount comes from captured payments, so a later renewal is not mistaken for the first charge", async () => {
  const { h, s, fresh } = await restart();
  const ev = h.normalize(await fresh.simulateRenewal(s.providerSubscriptionId));
  assert.equal(ev.subscription.paidCount, 2);
  assert.equal(ev.type, "subscription.charged");
});

test("restore refuses what it should: unknown ids, other providers, and ended subscriptions", async () => {
  const { h, s, fresh } = await restart();
  await assert.rejects(fresh.cancelSubscription("sub_sim_nope", { atCycleEnd: true }), /Payment provider error/);
  const row = [...h.subscriptions.rows.values()][0];
  row.provider = "razorpay";
  await assert.rejects(fresh.cancelSubscription(s.providerSubscriptionId, { atCycleEnd: true }), /Payment provider error/);
  row.provider = "simulated";
  row.status = "canceled";
  row.isLive = false;
  await assert.rejects(fresh.cancelSubscription(s.providerSubscriptionId, { atCycleEnd: false }), /Payment provider error/);
});

test("two parallel actions rebuild once", async () => {
  const { s, fresh, restores } = await restart();
  await Promise.all([fresh.cancelSubscription(s.providerSubscriptionId, { atCycleEnd: true }).catch(() => {}), fresh.simulateRenewal(s.providerSubscriptionId)]);
  assert.equal(restores(), 1);
});

test("the same provider without a restore hook behaves exactly as before (unknown subscription = error)", async () => {
  const { s } = await restart();
  const bare = createSimulatedProvider({ secret: "x" });
  await assert.rejects(bare.cancelSubscription(s.providerSubscriptionId, { atCycleEnd: true }), /Payment provider error/);
});

test("end to end after a restart: the billing service cancels and undoes, simulate/advance and renewal work", async () => {
  const { h, fresh, planLookup } = await restart();
  const c = createContainer({
    now: h.clock.now, graceDays: 3, provider: fresh, subscriptions: h.subscriptions, payments: h.payments, plans: planLookup,
    users: h.users, counters: h.counters, webhookEvents: h.webhookEvents, queueEmail: h.queueEmail, leaseStore: h.leaseStore,
    loadRenditions: async () => [], sleep: async () => {}, findSessions: async () => [], findProfiles: async () => [], findTitles: async () => [],
    log: { error() {}, warn() {}, log() {} },
  });
  const cancelled = await c.billing.cancel({ userId: "u1" });
  assert.equal(cancelled.subscription.cancelAtPeriodEnd, true);
  const undone = await c.billing.undoCancel({ userId: "u1" });
  assert.equal(undone.subscription.cancelAtPeriodEnd, false);
  const renewed = await c.simulate.renewal({ userId: "u1", outcome: "success" });
  assert.equal(renewed.subscription.status, "active");
  const failed = await c.simulate.renewal({ userId: "u1", outcome: "failure" });
  assert.equal(failed.subscription.status, "past_due");
  const advanced = await c.simulate.advance({ userId: "u1", days: 70 });
  assert.equal(advanced.entitlement.allowed, false);
});

test("the container itself wires the restore hook into a bare simulated provider", async () => {
  const { h, planLookup } = await restart();
  const bare = createSimulatedProvider({ secret: "harness_secret", now: h.clock.now }); // no hook, as getProvider() builds it
  const c = createContainer({
    now: h.clock.now, graceDays: 3, provider: bare, subscriptions: h.subscriptions, payments: h.payments, plans: planLookup,
    users: h.users, counters: h.counters, webhookEvents: h.webhookEvents, queueEmail: h.queueEmail, leaseStore: h.leaseStore,
    loadRenditions: async () => [], sleep: async () => {}, findSessions: async () => [], findProfiles: async () => [], findTitles: async () => [],
    log: { error() {}, warn() {}, log() {} },
  });
  const res = await c.billing.cancel({ userId: "u1" });
  assert.equal(res.subscription.cancelAtPeriodEnd, true);
});
