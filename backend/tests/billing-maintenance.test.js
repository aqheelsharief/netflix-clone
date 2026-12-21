import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";
import { createMaintenance } from "../services/billing/maintenance.js";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const sub = (h, id) => h.subscriptions.rows.get(id);
const pay = async (h, { userId = "u1", planCode = "standard" } = {}) => {
  const { subscription, checkout } = await h.billing.subscribe({ userId, planCode });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  await h.billing.verifyCheckout({ userId, kind: "subscription", fields: r.checkoutFields });
  return { id: subscription.id, providerId: checkout.subscriptionId };
};

test("expire_incomplete: a start nobody paid for is closed after 24 h, quietly, and the gateway row too", async () => {
  const h = await buildBillingHarness();
  const { subscription, checkout } = await h.billing.subscribe({ userId: "u1", planCode: "standard" });
  h.clock.advance(23 * HOUR);
  assert.equal((await h.maintenance.runSweeps()).actions, 0);
  h.clock.advance(2 * HOUR);
  const out = await h.maintenance.runSweeps();
  assert.equal(out.applied, 1);
  assert.equal(sub(h, subscription.id).status, "canceled");
  assert.equal(sub(h, subscription.id).isLive, false);
  assert.equal((await h.provider.fetchSubscription(checkout.subscriptionId)).status, "cancelled");
  assert.equal(h.queueEmail.sent.length, 0);
  const version = sub(h, subscription.id).version;
  assert.equal((await h.maintenance.runSweeps()).actions, 0);
  assert.equal(sub(h, subscription.id).version, version);
});

test("end_cancelled: a cancelled subscription ends exactly at the period end, no second email", async () => {
  const h = await buildBillingHarness();
  const { id } = await pay(h);
  await h.billing.cancel({ userId: "u1" });
  const end = sub(h, id).currentPeriodEnd.getTime();
  h.clock.advance(20 * DAY);
  assert.equal((await h.maintenance.runSweeps()).actions, 0);
  h.clock.advance(12 * DAY);
  const out = await h.maintenance.runSweeps();
  assert.equal(out.applied, 1);
  assert.equal(sub(h, id).status, "canceled");
  assert.equal(sub(h, id).isLive, false);
  assert.equal(sub(h, id).endedAt.getTime(), end);
  assert.deepEqual(h.leases.deleted, ["u1"]);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_subscription_canceled").length, 1);
});

test("expire_past_due: only after the grace period, then expired with one email and streams stopped", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  const { id, providerId } = await pay(h);
  h.clock.advance(31 * DAY);
  await h.deliver(await h.provider.simulateRenewalFailure(providerId));
  assert.equal(sub(h, id).status, "past_due");
  h.clock.advance(2 * DAY);
  assert.equal((await h.maintenance.runSweeps()).actions, 0); // still in grace
  h.clock.advance(2 * DAY);
  const out = await h.maintenance.runSweeps();
  assert.equal(out.applied, 1);
  assert.equal(sub(h, id).status, "expired");
  assert.equal(sub(h, id).isLive, false);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_subscription_expired").length, 1);
  assert.deepEqual(h.leases.deleted, ["u1"]);
});

test("an active subscription whose renewal never arrived also expires after the grace", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  const { id } = await pay(h);
  h.clock.advance(35 * DAY);
  assert.equal((await h.maintenance.runSweeps()).applied, 1);
  assert.equal(sub(h, id).status, "expired");
});

test("every sweep action is idempotent: run twice in a row and at the same time", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  const a = await pay(h, { userId: "u1" });
  await h.billing.subscribe({ userId: "u2", planCode: "basic" });
  const c = await pay(h, { userId: "u3", planCode: "basic" });
  await h.billing.cancel({ userId: "u3" });
  h.clock.advance(40 * DAY);
  await Promise.all([h.maintenance.runSweeps(), h.maintenance.runSweeps()]);
  const snapshot = JSON.stringify([...h.subscriptions.rows.values()]);
  const emails = h.queueEmail.sent.length;
  await h.maintenance.runSweeps();
  await h.maintenance.runSweeps();
  assert.equal(JSON.stringify([...h.subscriptions.rows.values()]), snapshot);
  assert.equal(h.queueEmail.sent.length, emails);
  assert.equal(h.queueEmail.sent.filter((m) => m.template === "billing_subscription_expired").length, 1);
  assert.equal(sub(h, a.id).status, "expired");
  assert.equal(sub(h, c.id).status, "canceled");
});

test("simulated auto-renew keeps the subscription alive when on, expiry shows when off", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  const { id } = await pay(h);
  h.clock.advance(31 * DAY + 4 * DAY);
  const renewing = createMaintenance({ subscriptions: h.subscriptions, applyEvent: h.applyEvent, provider: h.provider, webhookService: h.webhookService, now: h.clock.now, graceDays: 3, simulatedAutoRenew: true, log: { log() {}, warn() {}, error() {} } });
  const out = await renewing.runSweeps();
  assert.equal(out.renewed, 1);
  assert.equal(out.actions, 0);
  assert.equal(sub(h, id).status, "active");
  assert.equal(sub(h, id).currentPeriodStart.toISOString(), "2026-04-01T10:00:00.000Z");

  const h2 = await buildBillingHarness({ graceDays: 3 });
  const p2 = await pay(h2);
  h2.clock.advance(35 * DAY);
  assert.equal((await h2.maintenance.runSweeps()).renewed, 0);
  assert.equal(sub(h2, p2.id).status, "expired");
});

test("auto-renew never touches cancelled subscriptions", async () => {
  const h = await buildBillingHarness();
  const { id } = await pay(h);
  await h.billing.cancel({ userId: "u1" });
  h.clock.advance(32 * DAY);
  const renewing = createMaintenance({ subscriptions: h.subscriptions, applyEvent: h.applyEvent, provider: h.provider, webhookService: h.webhookService, now: h.clock.now, simulatedAutoRenew: true, log: { log() {}, warn() {}, error() {} } });
  const out = await renewing.runSweeps();
  assert.equal(out.renewed, 0);
  assert.equal(sub(h, id).status, "canceled");
});

test("renewal reminders: only active, non-cancelling subscriptions renewing within 3 days", async () => {
  const h = await buildBillingHarness();
  const a = await pay(h, { userId: "u1" });
  const b = await pay(h, { userId: "u2", planCode: "basic" });
  await h.billing.cancel({ userId: "u2" });
  h.clock.advance(10 * DAY);
  assert.deepEqual(await h.maintenance.findRenewalReminders({ daysBefore: 3 }), []);
  h.clock.advance(19 * DAY);
  const due = await h.maintenance.findRenewalReminders({ daysBefore: 3 });
  assert.equal(due.length, 1);
  assert.equal(due[0].subscriptionId, String(a.id));
  assert.equal(due[0].pricePaise, 29900);
  assert.equal(due[0].dedupeKey, `billing:renewal_reminder:${a.id}:${sub(h, a.id).currentPeriodEnd.getTime()}`);
  void b;
  h.clock.advance(3 * DAY);
  assert.deepEqual(await h.maintenance.findRenewalReminders({ daysBefore: 3 }), []); // period already over
});
