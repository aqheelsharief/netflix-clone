// Stage 8 gap-fillers: the "must prove" cases from doc 2 section 8.2 that the per-stage tests only covered in part.
import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";
import { createSimulatedProvider } from "../services/billing/providers/simulatedProvider.js";
import { createRazorpayProvider } from "../services/billing/providers/razorpayProvider.js";
import { hmacHex, signCheckout } from "../services/billing/providers/signing.js";

const DAY = 24 * 60 * 60 * 1000;
const SEC = 1000;
const MOVIE = { contentType: "movie", contentId: "m1" };
const sub = (h, id) => h.subscriptions.rows.get(id);
const pay = async (h, { userId = "u1", planCode = "standard" } = {}) => {
  const { subscription, checkout } = await h.billing.subscribe({ userId, planCode });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  await h.billing.verifyCheckout({ userId, kind: "subscription", fields: r.checkoutFields });
  return { id: subscription.id, providerId: checkout.subscriptionId };
};
const admit = (h, sessionId, maxStreams, userId = "u1") => h.streamLeases.admit({ userId, sessionId, profileId: "p1", content: MOVIE, quality: null, maxStreams });

// ---------- leases ----------
test("downgrade from 4 streams to 1: the oldest keeps its slot, all the others are denied at their next heartbeat", async () => {
  const h = await buildBillingHarness();
  await pay(h, { planCode: "premium" });
  for (const s of ["s1", "s2", "s3", "s4"]) {
    await admit(h, s, 4);
    h.clock.advance(1000);
  }
  assert.equal(h.leaseStore.rows.size, 4);
  [...h.subscriptions.rows.values()][0].planCode = "basic";
  h.clock.advance(30 * SEC);
  const outcome = {};
  for (const s of ["s4", "s2", "s1", "s3"]) {
    outcome[s] = await h.streamLeases.heartbeat({ userId: "u1", sessionId: s }).then(() => "ok", (e) => e.code);
  }
  assert.deepEqual(outcome, { s1: "ok", s2: "STREAM_LIMIT_REACHED", s3: "STREAM_LIMIT_REACHED", s4: "STREAM_LIMIT_REACHED" });
  assert.deepEqual([...h.leaseStore.rows.values()].map((r) => r.sessionId), ["s1"]);
});

test("one login session with two tabs holds one lease and one slot", async () => {
  const h = await buildBillingHarness();
  await pay(h, { planCode: "basic" });
  await admit(h, "same-session", 1);
  await admit(h, "same-session", 1); // the second tab
  assert.equal(h.leaseStore.rows.size, 1);
  await assert.rejects(admit(h, "other-device", 1), { code: "STREAM_LIMIT_REACHED" });
});

test("a lease that lapsed re-enters as the newest and cannot push out the stream that took its slot", async () => {
  const h = await buildBillingHarness();
  await pay(h, { planCode: "basic" });
  await admit(h, "old", 1);
  h.clock.advance(100 * SEC);
  await admit(h, "new", 1);
  await assert.rejects(h.streamLeases.heartbeat({ userId: "u1", sessionId: "old", content: { profileId: "p1", ...MOVIE } }), { code: "STREAM_LIMIT_REACHED" });
  assert.deepEqual([...h.leaseStore.rows.values()].map((r) => r.sessionId), ["new"]);
});

// ---------- maintenance ----------
test("sweeps pick exactly the right rows: expired-by-grace, ended-cancelled and abandoned starts; nothing else", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  const healthy = await pay(h, { userId: "healthy", planCode: "basic" });
  const cancelling = await pay(h, { userId: "cancelling", planCode: "basic" });
  await h.billing.cancel({ userId: "cancelling" });
  const failing = await pay(h, { userId: "failing", planCode: "basic" });
  h.clock.advance(31 * DAY);
  // everyone's period is over now; keep "healthy" paid by renewing it, let "failing" fail
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewal(healthy.providerId)) });
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(failing.providerId)) });
  const fresh = await h.billing.subscribe({ userId: "fresh", planCode: "basic" }); // incomplete, minutes old

  const first = await h.maintenance.runSweeps();
  assert.equal(first.actions, 1); // only the cancelled one (failing is still inside grace)
  assert.equal(sub(h, cancelling.id).status, "canceled");
  assert.equal(sub(h, healthy.id).status, "active");
  assert.equal(sub(h, failing.id).status, "past_due");
  assert.equal(sub(h, fresh.subscription.id).status, "incomplete");

  h.clock.advance(4 * DAY);
  const second = await h.maintenance.runSweeps();
  assert.ok(second.applied >= 2); // failing expired; the abandoned start closed; healthy (period over again) too
  assert.equal(sub(h, failing.id).status, "expired");
  assert.equal(sub(h, fresh.subscription.id).status, "canceled");
});

test("past-due plus grace: still allowed one second before the boundary, expired at the boundary", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  const { id } = await pay(h);
  const end = sub(h, id).currentPeriodEnd.getTime();
  h.clock.set(new Date(end + 3 * DAY - SEC));
  assert.equal((await h.maintenance.runSweeps()).actions, 0);
  assert.equal((await h.billing.getMySubscription({ userId: "u1" })).entitlement.allowed, true);
  h.clock.set(new Date(end + 3 * DAY));
  assert.equal((await h.maintenance.runSweeps()).applied, 1);
  assert.equal(sub(h, id).status, "expired");
  assert.equal((await h.billing.getMySubscription({ userId: "u1" })).entitlement.allowed, false);
});

// ---------- service ----------
test("listMyPayments never returns another user's rows, even with huge pages", async () => {
  const h = await buildBillingHarness();
  await pay(h, { userId: "u1", planCode: "basic" });
  await pay(h, { userId: "u2", planCode: "premium" });
  const mine = await h.billing.listMyPayments({ userId: "u1", page: 1, limit: 50 });
  const theirs = await h.billing.listMyPayments({ userId: "u2", page: 1, limit: 50 });
  assert.deepEqual(mine.items.map((p) => p.planCode), ["basic"]);
  assert.deepEqual(theirs.items.map((p) => p.planCode), ["premium"]);
  assert.equal((await h.billing.listMyPayments({ userId: "nobody" })).total, 0);
  const ids = new Set(mine.items.map((p) => p.id));
  assert.ok(theirs.items.every((p) => !ids.has(p.id)));
});

// ---------- providers: the same contract against both ----------
const flip = (hex) => (hex[0] === "0" ? "1" : "0") + hex.slice(1);
const makers = {
  simulated: () => createSimulatedProvider({ secret: "whsec" }),
  razorpay: () => createRazorpayProvider({ http: async () => ({}), keyId: "rzp_test_k", keySecret: "keysecret", webhookSecret: "whsec", log: { error() {}, warn() {}, log() {} } }),
};
const checkoutSecret = { simulated: "whsec", razorpay: "keysecret" };

for (const [name, make] of Object.entries(makers)) {
  test(`contract (${name}): signature round trip per kind; one flipped byte, a wrong length or a missing signature fail without throwing`, () => {
    const p = make();
    const sub = { kind: "subscription", paymentId: "pay_1", subscriptionId: "sub_1" };
    const order = { kind: "order", paymentId: "pay_1", orderId: "order_1" };
    for (const fields of [sub, order]) {
      const good = signCheckout(checkoutSecret[name], fields);
      assert.equal(p.verifyCheckoutSignature({ ...fields, signature: good }), true);
      assert.equal(p.verifyCheckoutSignature({ ...fields, signature: flip(good) }), false);
      assert.equal(p.verifyCheckoutSignature({ ...fields, signature: good.slice(2) }), false);
      assert.equal(p.verifyCheckoutSignature({ ...fields, signature: undefined }), false);
    }
    const raw = Buffer.from('{"event":"subscription.halted"}');
    const sig = hmacHex("whsec", raw);
    assert.equal(p.verifyWebhookSignature(raw, sig), true);
    assert.equal(p.verifyWebhookSignature(raw, flip(sig)), false);
    assert.equal(p.verifyWebhookSignature(raw, "abc"), false);
    assert.equal(p.verifyWebhookSignature(raw, null), false);
    assert.equal(p.verifyWebhookSignature(Buffer.from('{"event":"subscription.halted" }'), sig), false);
  });

  test(`contract (${name}): unknown event types parse to null and garbage never throws`, () => {
    const p = make();
    assert.equal(p.parseWebhook(Buffer.from('{"event":"order.paid","payload":{}}'), {}), null);
    assert.equal(p.parseWebhook(Buffer.from("{{{"), {}), null);
    assert.equal(p.parseWebhook(Buffer.from("null"), {}), null);
  });
}

test("contract: a provider error from the gateway client is a 502 PAYMENT_PROVIDER_ERROR carrying no gateway text", async () => {
  const p = createRazorpayProvider({
    http: async () => {
      throw Object.assign(new Error("secret internal gateway text"), { status: 500, gatewayDescription: "do not leak" });
    },
    keyId: "rzp_test_k", keySecret: "s", webhookSecret: "w", log: { error() {}, warn() {}, log() {} },
  });
  for (const call of [() => p.ensurePlan({ code: "a", name: "A", pricePaise: 100 }), () => p.cancelSubscription("sub_1", { atCycleEnd: true }), () => p.createOrder({ amountPaise: 500, receipt: "r" })]) {
    await assert.rejects(call(), (e) => e.status === 502 && e.code === "PAYMENT_PROVIDER_ERROR" && !/secret|leak|gateway/i.test(e.message));
  }
});
