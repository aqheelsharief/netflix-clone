import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  addBillingPeriod, classifyChange, computeProration, computeEntitlement, applyEventToSubscription,
  formatReceiptNumber, allowedQualities, admitLease, sweepActions, MIN_PRORATION_PAISE, INCOMPLETE_MAX_AGE_MS,
} from "../services/billing/pure.js";

const D = (iso) => new Date(iso);
const DAY = 86400000;
const iso = (d) => d.toISOString();

// ---------- purity guard ----------
test("pure.js imports only config/constants.js and never reads the clock", () => {
  const src = readFileSync(new URL("../services/billing/pure.js", import.meta.url), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""); // comments may mention Date.now()
  const imports = [...code.matchAll(/^import .* from "(.*)";?$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["../../config/constants.js"]);
  assert.doesNotMatch(code, /Date\.now\(/);
  assert.doesNotMatch(code, /new Date\(\)/);
});

// ---------- addBillingPeriod ----------
test("addBillingPeriod: month-end clamping", () => {
  assert.equal(iso(addBillingPeriod(D("2026-01-31T10:00:00Z"))), "2026-02-28T10:00:00.000Z");
  assert.equal(iso(addBillingPeriod(D("2028-01-31T10:00:00Z"))), "2028-02-29T10:00:00.000Z"); // leap year
  assert.equal(iso(addBillingPeriod(D("2026-03-31T00:00:00Z"))), "2026-04-30T00:00:00.000Z");
  assert.equal(iso(addBillingPeriod(D("2026-12-31T23:59:59Z"))), "2027-01-31T23:59:59.000Z");
  assert.equal(iso(addBillingPeriod(D("2026-05-15T08:30:00Z"))), "2026-06-15T08:30:00.000Z");
});

test("addBillingPeriod: accepts ISO strings and epoch ms, rejects garbage", () => {
  assert.equal(iso(addBillingPeriod("2026-01-31T10:00:00Z")), "2026-02-28T10:00:00.000Z");
  assert.equal(iso(addBillingPeriod(D("2026-01-31T10:00:00Z").getTime())), "2026-02-28T10:00:00.000Z");
  for (const bad of [null, undefined, "nope", NaN]) assert.throws(() => addBillingPeriod(bad), TypeError);
});

// ---------- classifyChange ----------
test("classifyChange: by rank, even when the prices disagree", () => {
  const basic = { rank: 1, pricePaise: 99999 };
  const premium = { rank: 3, pricePaise: 1 };
  assert.equal(classifyChange(basic, premium), "upgrade");
  assert.equal(classifyChange(premium, basic), "downgrade");
  assert.equal(classifyChange(basic, { rank: 1, pricePaise: 5 }), "same");
});

// ---------- computeProration ----------
const period = { periodStart: D("2026-06-01T00:00:00Z"), periodEnd: D("2026-07-01T00:00:00Z") };
test("computeProration: mid-cycle is half the price difference, integer", () => {
  const mid = new Date((period.periodStart.getTime() + period.periodEnd.getTime()) / 2);
  const charge = computeProration({ currentPricePaise: 14900, newPricePaise: 29900, ...period, now: mid });
  assert.equal(charge, Math.round(29900 / 2) - Math.round(14900 / 2));
  assert.ok(Number.isInteger(charge));
});

test("computeProration: first second is (almost) the full difference", () => {
  const charge = computeProration({ currentPricePaise: 14900, newPricePaise: 29900, ...period, now: period.periodStart });
  assert.equal(charge, 15000);
});

test("computeProration: a tiny positive charge is raised to the 100 paise minimum", () => {
  const now = new Date(period.periodEnd.getTime() - 60 * 60 * 1000); // one hour left: raw difference is 21 paise
  const charge = computeProration({ currentPricePaise: 14900, newPricePaise: 29900, ...period, now });
  assert.equal(charge, MIN_PRORATION_PAISE);
});

test("computeProration: the very last second rounds to 0 (the minimum only applies to a positive result)", () => {
  const now = new Date(period.periodEnd.getTime() - 1000);
  assert.equal(computeProration({ currentPricePaise: 14900, newPricePaise: 29900, ...period, now }), 0);
});

test("computeProration: at or after the period end is 0, never negative, never above 'remaining = 1'", () => {
  for (const now of [period.periodEnd, new Date(period.periodEnd.getTime() + DAY)]) {
    assert.equal(computeProration({ currentPricePaise: 14900, newPricePaise: 29900, ...period, now }), 0);
  }
  // before the period start: remaining is clamped to 1
  const early = new Date(period.periodStart.getTime() - 5 * DAY);
  assert.equal(computeProration({ currentPricePaise: 14900, newPricePaise: 29900, ...period, now: early }), 15000);
  // a cheaper target never produces a negative charge
  assert.equal(computeProration({ currentPricePaise: 49900, newPricePaise: 14900, ...period, now: period.periodStart }), 0);
});

test("computeProration: floats and negatives are refused, an inverted period charges nothing", () => {
  const base = { currentPricePaise: 14900, newPricePaise: 29900, ...period, now: period.periodStart };
  assert.throws(() => computeProration({ ...base, newPricePaise: 299.5 }), TypeError);
  assert.throws(() => computeProration({ ...base, currentPricePaise: -1 }), TypeError);
  assert.throws(() => computeProration({ ...base, now: "garbage" }), TypeError);
  assert.equal(computeProration({ ...base, periodStart: period.periodEnd, periodEnd: period.periodStart }), 0);
});

// ---------- computeEntitlement ----------
const plan = { code: "standard", maxStreams: 2, maxQuality: 720, rank: 2 };
const base = {
  planCode: "standard", status: "active", currentPeriodStart: D("2026-06-01T00:00:00Z"),
  currentPeriodEnd: D("2026-07-01T00:00:00Z"), cancelAtPeriodEnd: false, pendingPlanCode: null,
};
const ent = (over, now, graceDays = 3, p = plan) =>
  computeEntitlement({ subscription: { ...base, ...over }, plan: p, now: D(now), graceDays });

test("entitlement 1: no subscription, or incomplete/canceled/expired -> SUBSCRIPTION_REQUIRED", () => {
  assert.equal(computeEntitlement({ subscription: null, plan, now: D("2026-06-10T00:00:00Z") }).reason, "SUBSCRIPTION_REQUIRED");
  for (const status of ["incomplete", "canceled", "expired"]) {
    const r = ent({ status }, "2026-06-10T00:00:00Z");
    assert.equal(r.allowed, false, status);
    assert.equal(r.reason, "SUBSCRIPTION_REQUIRED", status);
    assert.equal(r.maxStreams, 0);
  }
});

test("entitlement 2: active or past_due inside the paid period is allowed with the plan's limits", () => {
  for (const status of ["active", "past_due"]) {
    const r = ent({ status }, "2026-06-10T00:00:00Z");
    assert.equal(r.allowed, true);
    assert.equal(r.inGrace, false);
    assert.equal(r.maxStreams, 2);
    assert.equal(r.maxQuality, 720);
    assert.equal(r.planCode, "standard");
    assert.equal(r.reason, null);
  }
});

test("entitlement 3: cancelling and the period is over -> denied, no grace", () => {
  assert.equal(ent({ cancelAtPeriodEnd: true }, "2026-06-30T23:59:59Z").allowed, true);
  assert.equal(ent({ cancelAtPeriodEnd: true }, "2026-07-01T00:00:00Z").allowed, false);
  assert.equal(ent({ cancelAtPeriodEnd: true }, "2026-07-01T00:00:01Z").allowed, false);
  assert.equal(ent({ cancelAtPeriodEnd: true }, "2026-07-02T00:00:00Z").allowed, false);
});

test("entitlement 4: grace boundaries, one second either side", () => {
  const r0 = ent({}, "2026-06-30T23:59:59Z");
  assert.equal(r0.allowed, true);
  assert.equal(r0.inGrace, false);
  const r1 = ent({}, "2026-07-01T00:00:00Z"); // exactly at the end: grace starts
  assert.equal(r1.allowed, true);
  assert.equal(r1.inGrace, true);
  assert.equal(iso(r1.accessEndsAt), "2026-07-04T00:00:00.000Z");
  assert.equal(ent({}, "2026-07-03T23:59:59Z").allowed, true); // one second before grace ends
  const after = ent({}, "2026-07-04T00:00:00Z"); // grace over
  assert.equal(after.allowed, false);
  assert.equal(after.reason, "SUBSCRIPTION_REQUIRED");
  assert.equal(ent({}, "2026-07-04T00:00:01Z").allowed, false);
});

test("entitlement 4b: grace of 0 days means access stops at the period end", () => {
  assert.equal(ent({}, "2026-06-30T23:59:59Z", 0).allowed, true);
  assert.equal(ent({}, "2026-07-01T00:00:00Z", 0).allowed, false);
});

test("entitlement 5: limits come from the held plan, never from pendingPlanCode", () => {
  const r = ent({ pendingPlanCode: "basic", pendingChangeAt: base.currentPeriodEnd }, "2026-06-10T00:00:00Z");
  assert.equal(r.planCode, "standard");
  assert.equal(r.maxStreams, 2);
});

test("entitlement 6: a missing plan document denies with PLAN_NOT_FOUND (never defaults to premium)", () => {
  const r = ent({}, "2026-06-10T00:00:00Z", 3, null);
  assert.equal(r.allowed, false);
  assert.equal(r.reason, "PLAN_NOT_FOUND");
});

test("entitlement 7: missing period end or invalid now denies instead of throwing", () => {
  assert.equal(ent({ currentPeriodEnd: null }, "2026-06-10T00:00:00Z").allowed, false);
  assert.equal(computeEntitlement({ subscription: base, plan, now: "garbage", graceDays: 3 }).allowed, false);
});

test("entitlement: accessEndsAt is the period end for a cancelling subscription", () => {
  assert.equal(iso(ent({ cancelAtPeriodEnd: true }, "2026-06-10T00:00:00Z").accessEndsAt), "2026-07-01T00:00:00.000Z");
});

// ---------- formatReceiptNumber ----------
test("formatReceiptNumber: zero-pads to 6 digits and never truncates", () => {
  assert.equal(formatReceiptNumber(2026, 1), "NFX-2026-000001");
  assert.equal(formatReceiptNumber(2026, 123), "NFX-2026-000123");
  assert.equal(formatReceiptNumber(2027, 999999), "NFX-2027-999999");
  assert.equal(formatReceiptNumber(2026, 1234567), "NFX-2026-1234567");
  for (const [y, s] of [[26, 1], [2026, 0], [2026, 1.5], [2026, -3]]) assert.throws(() => formatReceiptNumber(y, s), TypeError);
});

// ---------- allowedQualities ----------
test("allowedQualities: ladder values at or below the cap that the content has, ascending", () => {
  const renditions = [{ quality: 1080 }, { quality: 480 }, { quality: 720 }];
  assert.deepEqual(allowedQualities(480, renditions), [480]);
  assert.deepEqual(allowedQualities(720, renditions), [480, 720]);
  assert.deepEqual(allowedQualities(1080, renditions), [480, 720, 1080]);
  assert.deepEqual(allowedQualities(480, [{ quality: 1080 }]), []); // nothing at or under the cap
  assert.deepEqual(allowedQualities(1080, []), []);
  assert.deepEqual(allowedQualities(1080, undefined), []);
  assert.deepEqual(allowedQualities(1080, [{ quality: 360 }, { quality: 720 }, { quality: 720 }]), [720]);
});

// ---------- admitLease ----------
const now = D("2026-06-10T12:00:00Z");
const lease = (id, createdMin, over = {}) => ({
  _id: id, sessionId: `s-${id}`, createdAt: new Date(now.getTime() - createdMin * 60000),
  expiresAt: new Date(now.getTime() + 60000), ...over,
});

test("admitLease: Basic (1 stream) admits the oldest, refuses the newer one", () => {
  const leases = [lease("a", 10), lease("b", 1)];
  assert.deepEqual(admitLease({ leases, mine: { _id: "a" }, maxStreams: 1, now }), { admitted: true, victimIds: ["b"] });
  assert.deepEqual(admitLease({ leases, mine: { _id: "b" }, maxStreams: 1, now }), { admitted: false, victimIds: ["b"] });
});

test("admitLease: Standard admits two, the third is the victim", () => {
  const leases = [lease("a", 30), lease("b", 20), lease("c", 1)];
  assert.equal(admitLease({ leases, mine: { _id: "b" }, maxStreams: 2, now }).admitted, true);
  const r = admitLease({ leases, mine: { _id: "c" }, maxStreams: 2, now });
  assert.equal(r.admitted, false);
  assert.deepEqual(r.victimIds, ["c"]);
});

test("admitLease: identical createdAt is broken by _id, so concurrent requests agree", () => {
  const t = 5;
  const leases = [lease("b", t), lease("a", t)];
  const asA = admitLease({ leases, mine: { _id: "a" }, maxStreams: 1, now });
  const asB = admitLease({ leases, mine: { _id: "b" }, maxStreams: 1, now });
  assert.equal(asA.admitted, true);
  assert.equal(asB.admitted, false); // exactly one wins, never both and never neither
  assert.deepEqual(asA.victimIds, asB.victimIds);
});

test("admitLease: expired leases are ignored, a downgrade 4 -> 1 keeps the oldest", () => {
  const leases = [lease("a", 50), lease("b", 40), lease("c", 30), lease("d", 20), lease("old", 90, { expiresAt: new Date(now.getTime() - 1) })];
  const r = admitLease({ leases, mine: { _id: "a" }, maxStreams: 1, now });
  assert.equal(r.admitted, true);
  assert.deepEqual(r.victimIds, ["b", "c", "d"]);
  assert.equal(admitLease({ leases, mine: { _id: "old" }, maxStreams: 4, now }).admitted, false); // expired = not mine anymore
});

test("admitLease: finds my lease by sessionId, a missing lease or bad maxStreams is never admitted", () => {
  const leases = [lease("a", 5)];
  assert.equal(admitLease({ leases, mine: { sessionId: "s-a" }, maxStreams: 1, now }).admitted, true);
  assert.equal(admitLease({ leases, mine: { _id: "zzz" }, maxStreams: 1, now }).admitted, false);
  assert.equal(admitLease({ leases, mine: { _id: "a" }, maxStreams: 0, now }).admitted, false);
  assert.equal(admitLease({ leases: undefined, mine: { _id: "a" }, maxStreams: 1, now }).admitted, false);
});

// ---------- state machine ----------
const T0 = D("2026-06-01T00:00:00Z");
const NOW = D("2026-06-10T00:00:00Z");
const sub = (over = {}) => ({
  _id: "sub1", planCode: "basic", status: "active", isLive: true,
  currentPeriodStart: T0, currentPeriodEnd: D("2026-07-01T00:00:00Z"),
  cancelAtPeriodEnd: false, canceledAt: null, pendingPlanCode: null, pendingChangeAt: null,
  lastEventAt: null, pastDueSince: null, createdAt: T0, ...over,
});
const ev = (type, over = {}) => ({
  eventId: "e1", type, createdAt: NOW, providerSubscriptionId: "sim_sub_1", notes: {},
  payment: { providerPaymentId: "sim_pay_1", amountPaise: 14900, capturedAt: NOW }, subscription: null, refund: null, ...over,
});
const run = (subscription, event, extra = {}) => applyEventToSubscription({ subscription, event, now: NOW, graceDays: 3, ...extra });

test("T1 subscription.activated: incomplete -> active with a period, receipt + started email", () => {
  const r = run(sub({ status: "incomplete", currentPeriodStart: null, currentPeriodEnd: null }), ev("subscription.activated"));
  assert.equal(r.patch.status, "active");
  assert.equal(r.patch.isLive, true);
  assert.equal(iso(r.patch.currentPeriodStart), iso(NOW));
  assert.equal(iso(r.patch.currentPeriodEnd), "2026-07-10T00:00:00.000Z");
  assert.deepEqual(r.effects, ["receipt:assign", "email:subscription_started"]);
  assert.equal(iso(r.patch.lastEventAt), iso(NOW));
});

test("T1b first payment.captured also activates (verify path), uses the gateway period when given", () => {
  const e = ev("payment.captured", { subscription: { currentStart: D("2026-06-09T00:00:00Z"), currentEnd: D("2026-07-09T00:00:00Z") } });
  const r = run(sub({ status: "incomplete" }), e);
  assert.equal(r.patch.status, "active");
  assert.equal(iso(r.patch.currentPeriodEnd), "2026-07-09T00:00:00.000Z");
});

test("T1c activation on an already-active subscription changes nothing", () => {
  const r = run(sub(), ev("subscription.activated"));
  assert.deepEqual(r.patch, {});
  assert.equal(r.ignored, "already_active");
});

test("T1d an activation carrying another plan id converges the local plan and re-snapshots the price", () => {
  const e = ev("subscription.activated", { subscription: { planCode: "premium" } });
  const r = run(sub({ status: "incomplete" }), e);
  assert.equal(r.patch.planCode, "premium");
  assert.ok(r.effects.includes("price:snapshot"));
});

test("T2 subscription.charged (renewal): period moves forward, pastDueSince cleared, receipt + success email", () => {
  const r = run(sub({ status: "past_due", pastDueSince: D("2026-07-01T00:00:00Z") }), ev("subscription.charged", { subscription: { paidCount: 2 } }));
  assert.equal(r.patch.status, "active");
  assert.equal(iso(r.patch.currentPeriodStart), "2026-07-01T00:00:00.000Z");
  assert.equal(iso(r.patch.currentPeriodEnd), "2026-08-01T00:00:00.000Z");
  assert.equal(r.patch.pastDueSince, null);
  assert.deepEqual(r.effects, ["receipt:assign", "email:payment_success"]);
});

test("T2b renewal applies a scheduled downgrade and re-snapshots the price", () => {
  const s = sub({ planCode: "premium", pendingPlanCode: "basic", pendingChangeAt: D("2026-07-01T00:00:00Z") });
  const r = run(s, ev("subscription.charged", { subscription: { paidCount: 2 } }));
  assert.equal(r.patch.planCode, "basic");
  assert.equal(r.patch.pendingPlanCode, null);
  assert.equal(r.patch.pendingChangeAt, null);
  assert.ok(r.effects.includes("price:snapshot"));
});

test("T2c a pending downgrade that is NOT due yet is left alone", () => {
  const s = sub({ planCode: "premium", pendingPlanCode: "basic", pendingChangeAt: D("2026-08-01T00:00:00Z") });
  const r = run(s, ev("subscription.charged", { subscription: { paidCount: 2 } }));
  assert.equal(r.patch.planCode, undefined);
});

test("T2d the INITIAL charge (paidCount 1): activates an incomplete sub, is ignored on an active one", () => {
  const first = ev("subscription.charged", { subscription: { paidCount: 1 } });
  assert.equal(run(sub({ status: "incomplete" }), first).patch.status, "active");
  const again = run(sub(), first);
  assert.deepEqual(again.patch, {});
  assert.equal(again.ignored, "initial_charge");
});

test("T2e a renewal whose period end we already have is ignored (no double advance)", () => {
  const e = ev("subscription.charged", { subscription: { paidCount: 2, currentEnd: D("2026-07-01T00:00:00Z") } });
  assert.equal(run(sub(), e).ignored, "already_applied");
});

test("T3 payment.failed (renewal): active -> past_due, pastDueSince set, failed email", () => {
  const r = run(sub(), ev("payment.failed", { payment: { providerPaymentId: "p9", amountPaise: 14900 } }));
  assert.equal(r.patch.status, "past_due");
  assert.equal(iso(r.patch.pastDueSince), iso(NOW));
  assert.deepEqual(r.effects, ["email:payment_failed"]);
});

test("T3b payment.failed while already past_due: no status change, email effect (deduped per day by the caller)", () => {
  const r = run(sub({ status: "past_due", pastDueSince: D("2026-07-01T00:00:00Z") }), ev("payment.failed"));
  assert.equal(r.patch.status, undefined);
  assert.equal(r.patch.pastDueSince, undefined);
  assert.deepEqual(r.effects, ["email:payment_failed"]);
});

test("T3c payment.failed on an incomplete sub (initial) changes nothing, no email; failed proration too", () => {
  const initial = run(sub({ status: "incomplete" }), ev("payment.failed"));
  assert.deepEqual(initial.patch, {});
  assert.deepEqual(initial.effects, []);
  const proration = run(sub(), ev("payment.failed", { notes: { kind: "upgrade", toPlanCode: "premium" } }));
  assert.deepEqual(proration.patch, {});
  assert.deepEqual(proration.effects, []);
});

test("T4 subscription.halted: grace still applies (doc 1 D12) -> past_due, never an immediate expiry", () => {
  const fromActive = run(sub(), ev("subscription.halted"));
  assert.equal(fromActive.patch.status, "past_due");
  assert.equal(fromActive.patch.isLive, undefined);
  const fromPastDue = run(sub({ status: "past_due", pastDueSince: NOW }), ev("subscription.halted"));
  assert.equal(fromPastDue.patch.status, undefined);
  assert.equal(fromPastDue.ignored, "already_past_due");
});

test("T5 subscription.cancelled (provider-initiated): canceled now, email + lease revoke", () => {
  const r = run(sub(), ev("subscription.cancelled"));
  assert.equal(r.patch.status, "canceled");
  assert.equal(r.patch.isLive, false);
  assert.equal(iso(r.patch.endedAt), iso(NOW));
  assert.deepEqual(r.effects, ["email:subscription_canceled", "leases:revoke"]);
});

test("T5b cancelled after OUR cancel request (cancelAtPeriodEnd): no second email, and not before the period end", () => {
  const ours = sub({ cancelAtPeriodEnd: true, canceledAt: D("2026-06-05T00:00:00Z") });
  assert.equal(run(ours, ev("subscription.cancelled")).ignored, "cancel_waits_for_period_end");
  const late = applyEventToSubscription({ subscription: ours, event: ev("subscription.cancelled"), now: D("2026-07-01T00:00:00Z"), graceDays: 3 });
  assert.equal(late.patch.status, "canceled");
  assert.equal(iso(late.patch.endedAt), "2026-07-01T00:00:00.000Z"); // endedAt = currentPeriodEnd
  assert.deepEqual(late.effects, ["leases:revoke"]);
});

test("T5c an abandoned (incomplete) subscription cancelled by the gateway just ends, no email", () => {
  const r = run(sub({ status: "incomplete" }), ev("subscription.cancelled"));
  assert.equal(r.patch.status, "canceled");
  assert.deepEqual(r.effects, []);
});

test("T6 subscription.completed behaves like a cancel but sends no cancellation email", () => {
  const r = run(sub(), ev("subscription.completed"));
  assert.equal(r.patch.status, "canceled");
  assert.deepEqual(r.effects, ["leases:revoke"]);
});

test("T7 proration payment.captured: plan switches now, receipt + plan_changed + price snapshot, pending cleared", () => {
  const s = sub({ pendingPlanCode: "basic", pendingChangeAt: D("2026-07-01T00:00:00Z") });
  const e = ev("payment.captured", { notes: { kind: "upgrade", toPlanCode: "premium" } });
  const r = run(s, e);
  assert.equal(r.patch.planCode, "premium");
  assert.equal(r.patch.pendingPlanCode, null);
  assert.deepEqual(r.effects, ["receipt:assign", "price:snapshot", "email:plan_changed"]);
  // replay: plan already is the target -> no second email
  const again = run(sub({ planCode: "premium" }), e);
  assert.deepEqual(again.patch, {});
  assert.deepEqual(again.effects, ["receipt:assign"]);
  assert.equal(again.ignored, "already_applied");
});

test("T7b proration needs an active subscription and a target plan", () => {
  const e = ev("payment.captured", { notes: { kind: "upgrade", toPlanCode: "premium" } });
  assert.equal(run(sub({ status: "past_due" }), e).ignored, "proration_needs_active");
  assert.equal(run(sub(), ev("payment.captured", { notes: { kind: "upgrade" } })).ignored, "missing_target_plan");
});

test("T7c a proration capture is applied even if a newer renewal event was seen first (no stale rule)", () => {
  const e = ev("payment.captured", { createdAt: D("2026-06-05T00:00:00Z"), notes: { kind: "upgrade", toPlanCode: "premium" } });
  const r = run(sub({ lastEventAt: D("2026-06-09T00:00:00Z") }), e);
  assert.equal(r.patch.planCode, "premium");
});

test("T7d a payment.captured on a live subscription (activation came first) only ensures a receipt", () => {
  const r = run(sub(), ev("payment.captured"));
  assert.deepEqual(r.patch, {});
  assert.deepEqual(r.effects, ["receipt:assign"]);
});

test("T8 refund.processed: status untouched, even on an ended subscription", () => {
  for (const status of ["active", "past_due", "canceled", "expired"]) {
    const r = run(sub({ status, isLive: ["active", "past_due"].includes(status) }), ev("refund.processed", { refund: { amountPaise: 100 } }));
    assert.deepEqual(r.patch, {}, status);
    assert.deepEqual(r.effects, [], status);
  }
});

test("T9 terminal: a late event never resurrects an ended subscription", () => {
  for (const status of ["canceled", "expired"]) {
    for (const type of ["subscription.activated", "subscription.charged", "payment.captured", "payment.failed", "subscription.halted"]) {
      const r = run(sub({ status, isLive: false }), ev(type, { subscription: { paidCount: 2 } }));
      assert.deepEqual(r.patch, {}, `${status} ${type}`);
      assert.deepEqual(r.effects, [], `${status} ${type}`);
      assert.equal(r.ignored, "terminal");
    }
  }
});

test("T10 stale: an event older than lastEventAt does not touch status; an equal timestamp is fine", () => {
  const s = sub({ lastEventAt: D("2026-06-09T00:00:00Z") });
  const old = run(s, ev("payment.failed", { createdAt: D("2026-06-08T00:00:00Z") }));
  assert.deepEqual(old.patch, {});
  assert.equal(old.ignored, "stale_event");
  assert.equal(run(s, ev("payment.failed", { createdAt: D("2026-06-09T00:00:00Z") })).patch.status, "past_due");
});

test("T10b lastEventAt only moves forward", () => {
  const s = sub({ lastEventAt: D("2026-06-09T00:00:00Z") });
  const newer = run(s, ev("payment.failed", { createdAt: D("2026-06-09T12:00:00Z") }));
  assert.equal(iso(newer.patch.lastEventAt), "2026-06-09T12:00:00.000Z");
  const equal = run(s, ev("payment.failed", { createdAt: D("2026-06-09T00:00:00Z") }));
  assert.equal(equal.patch.lastEventAt, undefined);
});

test("T11 internal.expire_incomplete: only after 24 h, ends canceled with no email", () => {
  const s = sub({ status: "incomplete", createdAt: new Date(NOW.getTime() - INCOMPLETE_MAX_AGE_MS) });
  const r = run(s, ev("internal.expire_incomplete"));
  assert.equal(r.patch.status, "canceled");
  assert.equal(r.patch.isLive, false);
  assert.deepEqual(r.effects, []);
  assert.equal(run(sub({ status: "incomplete", createdAt: new Date(NOW.getTime() - INCOMPLETE_MAX_AGE_MS + 1) }), ev("internal.expire_incomplete")).ignored, "too_new");
  assert.equal(run(sub(), ev("internal.expire_incomplete")).ignored, "not_incomplete");
});

test("T12 internal.end_cancelled: at or after the period end, endedAt = period end, no email", () => {
  const s = sub({ cancelAtPeriodEnd: true });
  const at = (iso2) => applyEventToSubscription({ subscription: s, event: ev("internal.end_cancelled"), now: D(iso2), graceDays: 3 });
  assert.equal(at("2026-06-30T23:59:59Z").ignored, "period_not_over");
  const r = at("2026-07-01T00:00:00Z");
  assert.equal(r.patch.status, "canceled");
  assert.equal(iso(r.patch.endedAt), "2026-07-01T00:00:00.000Z");
  assert.deepEqual(r.effects, ["leases:revoke"]);
  assert.equal(run(sub(), ev("internal.end_cancelled")).ignored, "not_cancelling");
});

test("T13 internal.expire_past_due: only after period end + grace, queues the expired email", () => {
  const s = sub({ status: "past_due", pastDueSince: D("2026-07-01T00:00:00Z") });
  const at = (iso2, subscription = s) => applyEventToSubscription({ subscription, event: ev("internal.expire_past_due"), now: D(iso2), graceDays: 3 });
  assert.equal(at("2026-07-03T23:59:59Z").ignored, "grace_not_over");
  const r = at("2026-07-04T00:00:00Z");
  assert.equal(r.patch.status, "expired");
  assert.equal(r.patch.isLive, false);
  assert.deepEqual(r.effects, ["email:subscription_expired", "leases:revoke"]);
  assert.equal(at("2026-07-10T00:00:00Z", sub({ cancelAtPeriodEnd: true })).ignored, "not_expirable"); // leavers are ended by end_cancelled
});

test("sweeps are idempotent: running a sweep event on its own result does nothing", () => {
  const s = sub({ cancelAtPeriodEnd: true });
  const first = applyEventToSubscription({ subscription: s, event: ev("internal.end_cancelled"), now: D("2026-07-02T00:00:00Z"), graceDays: 3 });
  const after = { ...s, ...first.patch };
  const second = applyEventToSubscription({ subscription: after, event: ev("internal.end_cancelled"), now: D("2026-07-02T00:00:00Z"), graceDays: 3 });
  assert.deepEqual(second.patch, {});
});

test("internal sweep events never move lastEventAt (they use the server clock, not the gateway's)", () => {
  const r = applyEventToSubscription({ subscription: sub({ status: "past_due" }), event: ev("internal.expire_past_due"), now: D("2026-08-01T00:00:00Z"), graceDays: 3 });
  assert.equal(r.patch.lastEventAt, undefined);
});

test("unknown event types, empty input and bad now never throw: empty patch + ignored", () => {
  assert.equal(run(sub(), ev("subscription.pending")).ignored, "unsupported_event");
  assert.equal(run(sub(), ev("totally.unknown")).ignored, "unsupported_event");
  assert.equal(applyEventToSubscription({ subscription: null, event: ev("x"), now: NOW }).ignored, "invalid_input");
  assert.equal(applyEventToSubscription({ subscription: sub(), event: {}, now: NOW }).ignored, "invalid_input");
  assert.equal(applyEventToSubscription({ subscription: sub(), event: ev("payment.failed"), now: "garbage" }).ignored, "invalid_input");
  assert.deepEqual(run(sub(), ev("totally.unknown")).effects, []);
});

test("every patch keeps isLive consistent with status", () => {
  const live = new Set(["incomplete", "active", "past_due"]);
  const cases = [
    [sub({ status: "incomplete" }), ev("subscription.activated")],
    [sub(), ev("payment.failed")],
    [sub(), ev("subscription.cancelled")],
    [sub({ status: "past_due" }), ev("subscription.charged", { subscription: { paidCount: 2 } })],
    [sub({ status: "incomplete" }), ev("subscription.cancelled")],
  ];
  for (const [s, e] of cases) {
    const { patch } = run(s, e);
    const merged = { ...s, ...patch };
    assert.equal(merged.isLive, live.has(merged.status), `${e.type} from ${s.status}`);
  }
});

// ---------- sweepActions ----------
test("sweepActions: selects exactly the right rows, ignores the rest", () => {
  const at = D("2026-07-05T00:00:00Z");
  const subs = [
    sub({ _id: "inc-old", status: "incomplete", createdAt: D("2026-07-03T00:00:00Z") }),
    sub({ _id: "inc-new", status: "incomplete", createdAt: D("2026-07-04T12:00:00Z") }),
    sub({ _id: "cancel-due", cancelAtPeriodEnd: true }),
    sub({ _id: "cancel-future", cancelAtPeriodEnd: true, currentPeriodEnd: D("2026-08-01T00:00:00Z") }),
    sub({ _id: "pastdue-expired", status: "past_due" }), // ended 1 Jul + 3 d = 4 Jul, now 5 Jul
    sub({ _id: "pastdue-in-grace", status: "past_due", currentPeriodEnd: D("2026-07-03T00:00:00Z") }),
    sub({ _id: "active-ok", currentPeriodEnd: D("2026-08-01T00:00:00Z") }),
    sub({ _id: "done", status: "canceled", isLive: false }),
    sub({ _id: "no-end", currentPeriodEnd: null }),
  ];
  const actions = sweepActions({ subscriptions: subs, now: at, graceDays: 3 });
  assert.deepEqual(actions, [
    { subscriptionId: "inc-old", action: "expire_incomplete" },
    { subscriptionId: "cancel-due", action: "end_cancelled" },
    { subscriptionId: "pastdue-expired", action: "expire_past_due" },
  ]);
});

test("sweepActions: grace boundary is exact, a scheduled downgrade is NOT a sweep, bad input returns []", () => {
  const s = sub({ pendingPlanCode: "basic", pendingChangeAt: D("2026-07-01T00:00:00Z") });
  assert.deepEqual(sweepActions({ subscriptions: [s], now: D("2026-07-04T00:00:00Z"), graceDays: 3 }), [{ subscriptionId: "sub1", action: "expire_past_due" }]);
  assert.deepEqual(sweepActions({ subscriptions: [s], now: D("2026-07-03T23:59:59Z"), graceDays: 3 }), []);
  assert.deepEqual(sweepActions({ subscriptions: null, now: NOW }), []);
  assert.deepEqual(sweepActions({ subscriptions: [s], now: "garbage" }), []);
});
