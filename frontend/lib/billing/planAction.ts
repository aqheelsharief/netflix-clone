import type { Me, Plan } from "./types";

/*
| What a plan card's button says and does. One pure function (doc 5, 2.2), no React, no dates library:
| the caller passes `fmt` to turn an ISO date into text, so this file imports nothing.
|
| The button never grants anything. It only chooses which screen opens; the server still decides.
*/
export type PlanActionKind =
  | "signin"            // logged out: go to login, come back to /pricing
  | "loading"           // logged in, /me not here yet
  | "subscribe"         // open checkout for this plan
  | "continue_checkout" // reopen the unfinished checkout (same plan)
  | "switch"            // abandoned checkout, but this is another plan: start a new checkout
  | "current"           // the plan the user is on (disabled)
  | "current_ending"    // the plan the user is on, cancelling (disabled)
  | "scheduled"         // a downgrade to this plan is already scheduled (disabled)
  | "upgrade"           // open the plan-change dialog
  | "downgrade"         // open the plan-change dialog
  | "link_billing"      // go to /account/billing
  | "blocked";          // disabled, the hint says why

export type PlanAction = {
  label: string;
  kind: PlanActionKind;
  disabled: boolean;
  /** Small line under the button, e.g. "Renews on 28 Nov 2026". */
  hint?: string;
  /** Present for kinds that navigate. */
  href?: string;
};

type PlanLike = Pick<Plan, "code" | "rank" | "pricePaise">;

export type PlanActionInput = {
  plan: PlanLike;
  me: Pick<Me, "subscription" | "plan" | "pendingPlan"> | null;
  loggedIn: boolean;
  /** True while a logged-in user's /me has not arrived. */
  meLoading?: boolean;
  fmt?: (iso: string | null) => string;
};

const BILLING = "/account/billing";
const UNDO_HINT = "Undo cancel on your billing page";
const FIX_HINT = "Fix your payment on your billing page";

const rankOf = (p: PlanLike) => (typeof p.rank === "number" ? p.rank : null);
// Rank decides; if a rank is missing, price decides (a dearer plan is a higher plan).
export const comparePlans = (a: PlanLike, b: PlanLike): number => {
  const ra = rankOf(a);
  const rb = rankOf(b);
  if (ra !== null && rb !== null && ra !== rb) return ra - rb;
  return a.pricePaise - b.pricePaise;
};

export function getPlanAction({ plan, me, loggedIn, meLoading = false, fmt = (iso) => iso ?? "" }: PlanActionInput): PlanAction {
  if (!loggedIn) return { label: "Sign in to subscribe", kind: "signin", disabled: false };
  if (meLoading || me === null) return { label: "Loading", kind: "loading", disabled: true };

  const sub = me.subscription;
  if (!sub || sub.status === "canceled" || sub.status === "expired") return { label: "Subscribe", kind: "subscribe", disabled: false };

  const isCurrent = sub.planCode === plan.code;

  if (sub.status === "incomplete") {
    return isCurrent
      ? { label: "Continue checkout", kind: "continue_checkout", disabled: false }
      : { label: "Switch to this plan", kind: "switch", disabled: false };
  }

  if (sub.status === "past_due") {
    return isCurrent
      ? { label: "Fix payment", kind: "link_billing", disabled: false, href: BILLING }
      : { label: FIX_HINT, kind: "blocked", disabled: true };
  }

  // active
  if (sub.cancelAtPeriodEnd) {
    return isCurrent
      ? { label: `Ends on ${fmt(sub.currentPeriodEnd)}`, kind: "current_ending", disabled: true }
      : { label: UNDO_HINT, kind: "blocked", disabled: true };
  }

  if (isCurrent) {
    return { label: "Current plan", kind: "current", disabled: true, hint: sub.currentPeriodEnd ? `Renews on ${fmt(sub.currentPeriodEnd)}` : undefined };
  }
  if (sub.pendingPlanCode === plan.code) {
    return { label: `Starts ${fmt(sub.pendingChangeAt ?? sub.currentPeriodEnd)}`, kind: "scheduled", disabled: true };
  }
  const current = me.plan;
  if (!current) return { label: "Manage on your billing page", kind: "link_billing", disabled: false, href: BILLING };
  return comparePlans(plan, current) > 0
    ? { label: "Upgrade", kind: "upgrade", disabled: false }
    : { label: "Downgrade", kind: "downgrade", disabled: false };
}
