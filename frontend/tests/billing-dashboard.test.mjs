import test, { mock } from "node:test";
import assert from "node:assert/strict";
import * as D from "../lib/billing/dashboardState.ts";
import { createStreamsPoller } from "../lib/billing/streamsPoller.ts";
import { createPlanChangeFlow } from "../lib/billing/planChangeFlow.ts";

const fmt = (iso) => (iso ? `D(${iso})` : "-");
const money = (p) => `Rs${p / 100}`;
const plan = (code, rank, pricePaise) => ({ code, name: code.toUpperCase(), rank, pricePaise });
const BASIC = plan("basic", 1, 14900), STD = plan("standard", 2, 29900), PREM = plan("premium", 3, 49900);
const sub = (o = {}) => ({ id: "s", planCode: "standard", status: "active", currentPeriodStart: "2026-12-01", currentPeriodEnd: "2027-01-01", cancelAtPeriodEnd: false, pendingPlanCode: null, pendingChangeAt: null, priceSnapshotPaise: 29900, pastDueSince: null, ...o });
const me = (s, o = {}) => ({ subscription: s, pendingPlan: null, entitlement: { allowed: true, inGrace: false, accessEndsAt: null }, ...o });
const banner = (m, canUndoCancel = true) => D.getStatusBanner({ me: m, fmt, canUndoCancel });

test("banner + chip: every row of 4.2", () => {
  for (const m of [null, me(null), me(sub({ status: "canceled" })), me(sub({ status: "expired", currentPeriodEnd: "2026-10-01" }))]) {
    const b = banner(m);
    assert.match(b.text, /^You don't have an active plan\./);
    assert.equal(b.action.kind, "view_plans");
    assert.equal(D.getStatusChip(m).label, "Ended");
  }
  assert.match(banner(me(sub({ status: "expired", currentPeriodEnd: "2026-10-01" }))).text, /ended on D\(2026-10-01\)/);

  const inc = me(sub({ status: "incomplete" }));
  assert.equal(banner(inc).text, "Your checkout wasn't finished.");
  assert.equal(banner(inc).action.kind, "continue_checkout");
  assert.equal(D.getStatusChip(inc).label, "Not started");

  assert.equal(banner(me(sub())), null);
  assert.equal(D.getStatusChip(me(sub())).label, "Active");

  const canc = me(sub({ cancelAtPeriodEnd: true }));
  assert.equal(banner(canc).text, "Your plan ends on D(2027-01-01). You can watch until then.");
  assert.equal(banner(canc).action.kind, "undo_cancel");
  assert.equal(banner(canc, false).action, null, "no undo button where the provider cannot undo");
  assert.equal(D.getStatusChip(canc).label, "Cancelling");

  const pend = me(sub({ pendingPlanCode: "basic", pendingChangeAt: "2027-01-01" }), { pendingPlan: BASIC });
  assert.equal(banner(pend).text, "You'll switch to BASIC on D(2027-01-01).");
  assert.equal(banner(pend).action.kind, "cancel_change");
  assert.equal(D.getStatusChip(pend).label, "Active");

  for (const m of [me(sub({ status: "past_due" }), { entitlement: { inGrace: true, accessEndsAt: "2027-01-04" } }), me(sub(), { entitlement: { inGrace: true, accessEndsAt: "2027-01-04" } })]) {
    const b = banner(m);
    assert.match(b.text, /^Your last payment failed\. You can keep watching until D\(2027-01-04\)\. We retry automatically/);
    assert.equal(b.action, null, "D49: no payment button");
    assert.equal(D.getStatusChip(m).label, "Payment overdue");
  }
});

test("Change plan / Cancel: enabled or disabled per state, with the reason", () => {
  const a = (m, o) => D.getSummaryActions({ me: m, ...o });
  assert.deepEqual(a(me(sub())).changePlan, { visible: true, enabled: true, reason: null });
  assert.equal(a(me(sub())).cancel.enabled, true);
  assert.deepEqual(a(me(sub({ cancelAtPeriodEnd: true }))).changePlan, { visible: true, enabled: false, reason: "Undo your cancellation first" });
  assert.equal(a(me(sub({ cancelAtPeriodEnd: true }))).cancel.visible, false, "hidden when already cancelling");
  assert.equal(a(me(sub({ status: "past_due" }))).changePlan.reason, "Resolve the failed payment first");
  assert.equal(a(me(sub({ status: "past_due" }))).cancel.visible, true);
  assert.equal(a(me(sub({ status: "incomplete" }))).changePlan.reason, "Finish checkout first");
  assert.equal(a(me(sub({ status: "incomplete" }))).cancel.visible, true);
  const none = a(me(null));
  assert.equal(none.changePlan.visible, false);
  assert.equal(none.cancel.visible, false);
  const busy = a(me(sub()), { busy: true });
  assert.equal(busy.changePlan.enabled, false);
  assert.equal(busy.cancel.enabled, false);
  assert.match(a(me(sub({ cancelAtPeriodEnd: true })), { canUndoCancel: false }).changePlan.reason, /subscribe again/);
});

test("change options: labelled Upgrade or Downgrade by rank, current excluded, scheduled flagged", () => {
  const o = D.getChangeOptions({ plans: [PREM, BASIC, STD], currentCode: "standard", pendingCode: "basic" });
  assert.deepEqual(o.map((x) => [x.plan.code, x.direction, x.scheduled]), [["basic", "downgrade", true], ["premium", "upgrade", false]]);
  assert.deepEqual(D.getChangeOptions({ plans: [BASIC], currentCode: "nope", pendingCode: null }), []);
});

test("quote text says 'About', shows the plan price and renewal date", () => {
  const t = D.upgradeQuoteText({ amountPaise: 12050, plan: PREM, renewalIso: "2027-01-01", fmtMoney: money, fmt });
  assert.equal(t, "About Rs120.5 today, then Rs499 per month from your next renewal on D(2027-01-01). The change starts as soon as you pay.");
  assert.equal(
    D.downgradeText({ toName: "BASIC", currentName: "STANDARD", whenIso: "2027-01-01", fmt }),
    "You'll switch to BASIC on D(2027-01-01). Until then you keep STANDARD. No refund for the current period.",
  );
});

test("cancel copy: normal, undo unsupported, past_due, incomplete", () => {
  const c = (m, canUndo = true) => D.getCancelCopy({ me: m, canUndo, fmt });
  assert.equal(c(me(sub())).title, "Cancel your subscription?");
  assert.equal(c(me(sub())).keepLabel, "Keep subscription");
  assert.equal(c(me(sub())).body, "You keep watching until D(2027-01-01). You won't be charged again. You can undo this any time before then.");
  assert.match(c(me(sub()), false).body, /After that you can subscribe again\.$/);
  assert.doesNotMatch(c(me(sub()), false).body, /undo/);
  assert.match(c(me(sub({ status: "past_due" }))).body, /access ends now/i);
  assert.match(c(me(sub({ status: "incomplete" }))).body, /unfinished checkout/);
  assert.equal(D.supportsUndoCancel("simulated"), true);
  assert.equal(D.supportsUndoCancel("razorpay"), false);
});

test("payments: description, chips, receipt only for paid rows, pagination merge", () => {
  assert.equal(D.describePayment({ kind: "initial", planCode: "basic" }, "Basic"), "Subscription: Basic");
  assert.equal(D.describePayment({ kind: "renewal", planCode: "basic" }), "Renewal: basic");
  assert.equal(D.describePayment({ kind: "upgrade_proration", planCode: "premium" }, "Premium"), "Plan upgrade: Premium");
  assert.deepEqual(["captured", "failed", "refunded", "created"].map((status) => D.paymentChip({ status }).label), ["Paid", "Failed", "Refunded", "Pending"]);
  assert.deepEqual(["captured", "failed", "refunded", "created", "authorized"].map((status) => D.hasReceipt({ status })), [true, false, false, false, false]);
  assert.equal(D.receiptHref("a/b"), "/account/billing/receipt/a%2Fb");
  const p = (id) => ({ id });
  assert.deepEqual(D.mergePayments([p(1), p(2)], { page: 2, payments: [p(2), p(3)] }).map((x) => x.id), [1, 2, 3]);
  assert.deepEqual(D.mergePayments([p(1), p(2)], { page: 1, payments: [p(9)] }).map((x) => x.id), [9]);
});

// ---------- streams poller (fake timers + visibilitychange) ----------
function fakeVisibility(initial = true) {
  const v = { visible: initial, cbs: new Set() };
  v.source = { isVisible: () => v.visible, onChange: (cb) => (v.cbs.add(cb), () => v.cbs.delete(cb)) };
  v.set = (x) => { v.visible = x; v.cbs.forEach((cb) => cb()); };
  return v;
}
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test("streams poller: loads now, every 15 s, pauses on a hidden tab, resumes with an immediate load", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const vis = fakeVisibility(true);
    let n = 0;
    const poller = createStreamsPoller({ load: async () => { n++; }, visibility: vis.source });
    poller.start();
    await settle();
    assert.equal(n, 1);
    mock.timers.tick(14_999); await settle();
    assert.equal(n, 1);
    mock.timers.tick(1); await settle();
    assert.equal(n, 2);

    vis.set(false);
    mock.timers.tick(60_000); await settle();
    assert.equal(n, 2, "nothing is requested while the tab is hidden");

    vis.set(true); await settle();
    assert.equal(n, 3, "back in view: load right away");
    mock.timers.tick(15_000); await settle();
    assert.equal(n, 4);

    poller.stop();
    mock.timers.tick(60_000); await settle();
    assert.equal(n, 4);
    assert.equal(vis.cbs.size, 0, "listener removed on stop");
  } finally {
    mock.timers.reset();
  }
});

test("streams poller: a failing load does not stop polling; never starts hidden", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const hidden = fakeVisibility(false);
    let n = 0;
    const p1 = createStreamsPoller({ load: async () => { n++; }, visibility: hidden.source });
    p1.start(); await settle(); mock.timers.tick(60_000); await settle();
    assert.equal(n, 0);
    p1.stop();

    const vis = fakeVisibility(true);
    let m = 0;
    const p2 = createStreamsPoller({ load: async () => { m++; throw new Error("x"); }, visibility: vis.source });
    p2.start(); await settle();
    mock.timers.tick(15_000); await settle();
    assert.equal(m, 2);
    p2.stop();
  } finally {
    mock.timers.reset();
  }
});

// ---------- plan change flow ----------
const flowDeps = (over = {}) => {
  const calls = { quote: [], down: [], done: [] };
  const flow = createPlanChangeFlow({
    api: {
      getUpgradeQuote: async (c) => { calls.quote.push(c); return { amountPaise: 12050, toPlanCode: c }; },
      downgrade: async (c) => { calls.down.push(c); await new Promise((r) => setTimeout(r, 1)); return { subscription: { id: "s" } }; },
      ...over.api,
    },
    describeError: (e) => ({ title: "T", message: String(e.message), action: null }),
    onDowngraded: (r) => calls.done.push(r),
  });
  return { flow, calls };
};

test("upgrade: select shows the quote (preview only, nothing created)", async () => {
  const { flow, calls } = flowDeps();
  const p = flow.select(PREM, "upgrade");
  assert.equal(flow.getState().step, "quoting");
  assert.equal(flow.canClose(), false);
  await p;
  assert.equal(flow.getState().step, "quote");
  assert.equal(flow.getState().quote.amountPaise, 12050);
  assert.deepEqual(calls.quote, ["premium"]);
  assert.equal(calls.down.length, 0);
});

test("downgrade: confirmation calls the API exactly once even on repeated clicks", async () => {
  const { flow, calls } = flowDeps();
  await flow.select(BASIC, "downgrade");
  assert.equal(flow.getState().step, "confirm_downgrade");
  assert.equal(calls.down.length, 0, "choosing does not call the API");
  await Promise.all([flow.confirmDowngrade(), flow.confirmDowngrade(), flow.confirmDowngrade()]);
  assert.deepEqual(calls.down, ["basic"]);
  assert.equal(calls.done.length, 1);
  assert.equal(flow.getState().step, "done");
});

test("quote error is shown in the app's words; back works; stale quote cannot overwrite", async () => {
  const { flow } = flowDeps({ api: { getUpgradeQuote: async () => { throw new Error("nope"); } } });
  await flow.select(PREM, "upgrade");
  assert.equal(flow.getState().step, "error");
  assert.equal(flow.getState().error.message, "nope");
  flow.back();
  assert.equal(flow.getState().step, "choose");

  let release;
  const slow = flowDeps({ api: { getUpgradeQuote: () => new Promise((r) => (release = () => r({ amountPaise: 1 }))) } });
  const p = slow.flow.select(PREM, "upgrade");
  slow.flow.back(); // ignored: a request is running
  assert.equal(slow.flow.getState().step, "quoting");
  release(); await p;
  assert.equal(slow.flow.getState().step, "quote");
});

test("downgrade failure -> error, no success callback", async () => {
  const { flow, calls } = flowDeps({ api: { downgrade: async () => { throw new Error("bad"); } } });
  await flow.select(BASIC, "downgrade");
  await flow.confirmDowngrade();
  assert.equal(flow.getState().step, "error");
  assert.equal(calls.done.length, 0);
});
