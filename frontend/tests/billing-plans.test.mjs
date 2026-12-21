import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { getPlanAction, comparePlans } from "../lib/billing/planAction.ts";
import { qualityLabel, screensLabel, sortPlans, isMostPopular, buildComparison } from "../lib/billing/planDisplay.ts";
import { safeNextPath } from "../lib/billing/redirect.ts";

const BASIC = { code: "basic", name: "Basic", pricePaise: 14900, currency: "INR", maxStreams: 1, maxQuality: 480, rank: 1, features: [] };
const STD = { code: "standard", name: "Standard", pricePaise: 29900, currency: "INR", maxStreams: 2, maxQuality: 720, rank: 2, features: ["Downloads"] };
const PREM = { code: "premium", name: "Premium", pricePaise: 49900, currency: "INR", maxStreams: 4, maxQuality: 1080, rank: 3, features: [] };
const PLANS = [BASIC, STD, PREM];

const fmt = (iso) => (iso ? `D(${iso.slice(0, 10)})` : "");
const meWith = (sub, plan = STD, pendingPlan = null) => ({ subscription: sub, plan, pendingPlan, entitlement: null });
const sub = (over = {}) => ({ id: "s1", planCode: "standard", status: "active", currentPeriodStart: "2026-11-01T00:00:00Z", currentPeriodEnd: "2026-12-01T00:00:00Z", cancelAtPeriodEnd: false, pendingPlanCode: null, pendingChangeAt: null, priceSnapshotPaise: 29900, pastDueSince: null, ...over });
const act = (plan, me, extra = {}) => getPlanAction({ plan, me, loggedIn: true, fmt, ...extra });
const pick = (a) => ({ label: a.label, kind: a.kind, disabled: a.disabled });

test("logged out: every card says 'Sign in to subscribe' and goes to login", () => {
  for (const p of PLANS) assert.deepEqual(pick(getPlanAction({ plan: p, me: null, loggedIn: false, fmt })), { label: "Sign in to subscribe", kind: "signin", disabled: false });
});

test("logged in but /me not here yet: a disabled 'Loading', never the wrong label", () => {
  for (const p of PLANS) assert.deepEqual(pick(getPlanAction({ plan: p, me: null, loggedIn: true, meLoading: true, fmt })), { label: "Loading", kind: "loading", disabled: true });
});

test("no subscription, canceled and expired: 'Subscribe' on every card", () => {
  for (const me of [meWith(null, null), meWith(sub({ status: "canceled" })), meWith(sub({ status: "expired" }))]) {
    for (const p of PLANS) assert.deepEqual(pick(act(p, me)), { label: "Subscribe", kind: "subscribe", disabled: false });
  }
});

test("incomplete (abandoned checkout): continue on the same plan, switch on the others", () => {
  const me = meWith(sub({ status: "incomplete" }));
  assert.deepEqual(pick(act(STD, me)), { label: "Continue checkout", kind: "continue_checkout", disabled: false });
  for (const p of [BASIC, PREM]) assert.deepEqual(pick(act(p, me)), { label: "Switch to this plan", kind: "switch", disabled: false });
});

test("active: current plan is disabled with the renewal date; higher is Upgrade; lower is Downgrade", () => {
  const me = meWith(sub());
  const cur = act(STD, me);
  assert.deepEqual(pick(cur), { label: "Current plan", kind: "current", disabled: true });
  assert.equal(cur.hint, "Renews on D(2026-12-01)");
  assert.deepEqual(pick(act(PREM, me)), { label: "Upgrade", kind: "upgrade", disabled: false });
  assert.deepEqual(pick(act(BASIC, me)), { label: "Downgrade", kind: "downgrade", disabled: false });
});

test("active and cancelling: 'Ends on {date}' on the current plan, the others disabled with the undo hint", () => {
  const me = meWith(sub({ cancelAtPeriodEnd: true }));
  assert.deepEqual(pick(act(STD, me)), { label: "Ends on D(2026-12-01)", kind: "current_ending", disabled: true });
  for (const p of [BASIC, PREM]) assert.deepEqual(pick(act(p, me)), { label: "Undo cancel on your billing page", kind: "blocked", disabled: true });
});

test("past_due: 'Fix payment' goes to the billing page on the current plan; the others are disabled", () => {
  const me = meWith(sub({ status: "past_due" }));
  const cur = act(STD, me);
  assert.deepEqual(pick(cur), { label: "Fix payment", kind: "link_billing", disabled: false });
  assert.equal(cur.href, "/account/billing");
  for (const p of [BASIC, PREM]) {
    const a = act(p, me);
    assert.equal(a.disabled, true);
    assert.equal(a.kind, "blocked");
    assert.equal(a.href, undefined);
  }
});

test("a scheduled downgrade shows on its own card, disabled, with its start date", () => {
  const me = meWith(sub({ pendingPlanCode: "basic", pendingChangeAt: "2026-12-01T00:00:00Z" }), STD, BASIC);
  assert.deepEqual(pick(act(BASIC, me)), { label: "Starts D(2026-12-01)", kind: "scheduled", disabled: true });
  assert.equal(act(PREM, me).kind, "upgrade");
});

test("exactly one card per state is 'current', and disabled buttons never carry an href", () => {
  const states = [sub(), sub({ cancelAtPeriodEnd: true }), sub({ status: "past_due" })];
  for (const s of states) {
    const actions = PLANS.map((p) => act(p, meWith(s)));
    assert.equal(actions.filter((a) => ["current", "current_ending", "link_billing"].includes(a.kind)).length, 1);
    for (const a of actions) if (a.disabled) assert.equal(a.href, undefined);
  }
});

test("a missing rank falls back to price; an unknown current plan sends the user to the billing page", () => {
  assert.ok(comparePlans({ code: "a", rank: null, pricePaise: 100 }, { code: "b", rank: null, pricePaise: 200 }) < 0);
  const a = act(PREM, { subscription: sub(), plan: null, pendingPlan: null });
  assert.deepEqual({ kind: a.kind, href: a.href }, { kind: "link_billing", href: "/account/billing" });
});

test("sortPlans orders by rank, whatever order the API sent", () => {
  assert.deepEqual(sortPlans([PREM, BASIC, STD]).map((p) => p.code), ["basic", "standard", "premium"]);
  assert.deepEqual(PLANS.map((p) => p.code), ["basic", "standard", "premium"], "input is not mutated");
});

test("the 'Most popular' badge is on rank 2 only", () => {
  assert.deepEqual(PLANS.map(isMostPopular), [false, true, false]);
});

test("plan facts are reworded from the API values, not invented", () => {
  assert.deepEqual([480, 720, 1080].map(qualityLabel), ["480p", "720p HD", "1080p Full HD"]);
  assert.equal(qualityLabel(null), "—");
  assert.equal(screensLabel(1), "1 screen at once");
  assert.equal(screensLabel(4), "4 screens at once");
  assert.equal(screensLabel(0), "—");
});

test("comparison rows come straight from the plans", () => {
  const rows = buildComparison(PLANS, (p) => `P${p}`);
  assert.deepEqual(rows, [
    { label: "Price per month", values: ["P14900", "P29900", "P49900"] },
    { label: "Screens at once", values: ["1", "2", "4"] },
    { label: "Video quality", values: ["480p", "720p HD", "1080p Full HD"] },
  ]);
});

test("safeNextPath accepts site paths only (no open redirect)", () => {
  assert.equal(safeNextPath("/pricing"), "/pricing");
  assert.equal(safeNextPath("/account/billing?x=1"), "/account/billing?x=1");
  for (const bad of ["//evil.com", "https://evil.com", "http://x", "/\\evil.com", "javascript:alert(1)", "evil.com", "", null, undefined, "/ pricing", "/a\nb", "/x".padEnd(300, "a"), "/javascript:alert(1)"]) {
    assert.equal(safeNextPath(bad), null, String(bad));
  }
});

test("the pricing files never hard-code a price, a screen count or a quality, and the comparison hides under 640px", () => {
  const files = ["app/pricing/page.tsx", "components/billing/PlanCard.tsx", "components/billing/PlanComparison.tsx"];
  for (const f of files) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.ok(!/\b(149|299|499)\b/.test(src), `${f} contains a price`);
    assert.ok(!/\b(480|720|1080)p?\b/.test(src), `${f} contains a quality`);
  }
  assert.match(fs.readFileSync(new URL("../components/billing/PlanComparison.tsx", import.meta.url), "utf8"), /COMPARISON_VISIBILITY = "hidden sm:block"/);
});

test("the pricing page opens nothing by itself: no effect calls checkout, and login returns with ?next=/pricing", () => {
  const src = fs.readFileSync(new URL("../app/pricing/page.tsx", import.meta.url), "utf8");
  assert.match(src, /\/login\?next=\/pricing/);
  const effects = [...src.matchAll(/useEffect\(\(\) => \{([\s\S]*?)\}, \[/g)].map((m) => m[1]).join("\n");
  assert.ok(!/onAction|openCheckout|toast|router\.push/.test(effects), "an effect must not open anything");
});

test("meLoading wins even if an old /me is still around (no stale label while reloading)", () => {
  assert.equal(getPlanAction({ plan: STD, me: meWith(sub()), loggedIn: true, meLoading: true, fmt }).kind, "loading");
});
