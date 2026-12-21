import type { Entitlement, Me, Payment, Plan, Subscription } from "./types";

/*
| Everything the billing dashboard decides, as pure functions (doc 5, section 4). No React, no runtime imports:
| dates and money are formatted by the caller (`fmt`, `fmtMoney`), which keeps this file testable on its own.
| None of this grants anything. It only chooses words and which buttons look enabled; the server still decides.
*/
type MeLike = Pick<Me, "subscription" | "pendingPlan" | "entitlement"> | null;

/** True while a payment is overdue (past_due or in grace). Drives the small dot on the navbar's Billing item. */
export const isPaymentOverdue = (me: MeLike): boolean => {
  const sub = me?.subscription ?? null;
  return !!sub && hasPlan(sub) && overdue(sub, me?.entitlement);
};

/*
| The optional "Pick a plan to start watching" strip on the home page (doc 5, 7.1, Could).
| Shown only to a logged-in, non-admin user whose billing has loaded and who cannot play; never while loading
| (no flash for subscribers), never in grace (they can still watch), and not after being dismissed this session.
*/
export const shouldShowPlanStrip = ({ loggedIn, isAdmin, billingReady, allowed, inGrace, dismissed }: { loggedIn: boolean; isAdmin: boolean; billingReady: boolean; allowed: boolean; inGrace: boolean; dismissed: boolean }): boolean =>
  loggedIn && !isAdmin && billingReady && !allowed && !inGrace && !dismissed;

export const PLAN_STRIP_SESSION_KEY = "billing.planStripDismissed.v1";
type SessionStore = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
export const readStripDismissed = (s: SessionStore | null | undefined): boolean => {
  try {
    return s?.getItem(PLAN_STRIP_SESSION_KEY) === "1";
  } catch {
    return false;
  }
};
export const writeStripDismissed = (s: SessionStore | null | undefined) => {
  try {
    s?.setItem(PLAN_STRIP_SESSION_KEY, "1");
  } catch {
    /* blocked storage: the strip simply comes back next time */
  }
};

export type Tone = "neutral" | "info" | "warning";
export type BannerAction = "view_plans" | "continue_checkout" | "undo_cancel" | "cancel_change";
export type StatusBanner = { key: string; tone: Tone; text: string; action: { kind: BannerAction; label: string } | null };
export type StatusChip = { label: string; tone: "good" | "neutral" | "warning" | "muted" };

const hasPlan = (sub: Subscription | null | undefined): boolean => !!sub && sub.status !== "canceled" && sub.status !== "expired";
const overdue = (sub: Subscription | null | undefined, ent: Entitlement | null | undefined) => sub?.status === "past_due" || !!ent?.inGrace;

export function getStatusBanner({ me, fmt, canUndoCancel }: { me: MeLike; fmt: (iso: string | null) => string; canUndoCancel: boolean }): StatusBanner | null {
  const sub = me?.subscription ?? null;
  if (!sub || !hasPlan(sub)) {
    const ended = sub?.currentPeriodEnd ? ` Your last plan ended on ${fmt(sub.currentPeriodEnd)}.` : "";
    return { key: "none", tone: "neutral", text: `You don't have an active plan.${ended}`, action: { kind: "view_plans", label: "View plans" } };
  }
  if (sub.status === "incomplete") {
    return { key: "incomplete", tone: "info", text: "Your checkout wasn't finished.", action: { kind: "continue_checkout", label: "Continue checkout" } };
  }
  if (overdue(sub, me?.entitlement)) {
    const until = me?.entitlement?.accessEndsAt ?? null;
    return {
      key: "past_due",
      tone: "warning",
      text: `Your last payment failed. You can keep watching${until ? ` until ${fmt(until)}` : " for a few more days"}. We retry automatically. If it keeps failing, your plan will end and you can subscribe again.`,
      action: null, // D49: no payment button
    };
  }
  if (sub.cancelAtPeriodEnd) {
    return {
      key: "cancelling",
      tone: "warning",
      text: `Your plan ends on ${fmt(sub.currentPeriodEnd)}. You can watch until then.`,
      action: canUndoCancel ? { kind: "undo_cancel", label: "Undo cancellation" } : null,
    };
  }
  if (me?.pendingPlan) {
    return {
      key: "pending_change",
      tone: "info",
      text: `You'll switch to ${me.pendingPlan.name} on ${fmt(sub.pendingChangeAt ?? sub.currentPeriodEnd)}.`,
      action: { kind: "cancel_change", label: "Cancel change" },
    };
  }
  return null;
}

export function getStatusChip(me: MeLike): StatusChip {
  const sub = me?.subscription ?? null;
  if (!sub || !hasPlan(sub)) return { label: "Ended", tone: "muted" };
  if (sub.status === "incomplete") return { label: "Not started", tone: "neutral" };
  if (overdue(sub, me?.entitlement)) return { label: "Payment overdue", tone: "warning" };
  if (sub.cancelAtPeriodEnd) return { label: "Cancelling", tone: "warning" };
  return { label: "Active", tone: "good" };
}

export type SummaryActions = {
  changePlan: { visible: boolean; enabled: boolean; reason: string | null };
  cancel: { visible: boolean; enabled: boolean };
};

export function getSummaryActions({ me, busy = false, canUndoCancel = true }: { me: MeLike; busy?: boolean; canUndoCancel?: boolean }): SummaryActions {
  const sub = me?.subscription ?? null;
  if (!sub || !hasPlan(sub)) return { changePlan: { visible: false, enabled: false, reason: null }, cancel: { visible: false, enabled: false } };

  let reason: string | null = null;
  if (sub.status === "incomplete") reason = "Finish checkout first";
  else if (overdue(sub, me?.entitlement)) reason = "Resolve the failed payment first";
  else if (sub.cancelAtPeriodEnd) reason = canUndoCancel ? "Undo your cancellation first" : "Your plan is ending. You can subscribe again after it ends.";

  return {
    changePlan: { visible: true, enabled: reason === null && !busy, reason },
    cancel: { visible: !(sub.status === "active" && sub.cancelAtPeriodEnd), enabled: !busy },
  };
}

// ---------- change plan ----------
export type ChangeOption = { plan: Plan; direction: "upgrade" | "downgrade"; scheduled: boolean };

// Same rule as comparePlans in planAction.ts (rank decides, price breaks a tie or a missing rank).
const rankDiff = (a: Pick<Plan, "rank" | "pricePaise">, b: Pick<Plan, "rank" | "pricePaise">) =>
  typeof a.rank === "number" && typeof b.rank === "number" && a.rank !== b.rank ? a.rank - b.rank : a.pricePaise - b.pricePaise;

export function getChangeOptions({ plans, currentCode, pendingCode }: { plans: Plan[]; currentCode: string | null; pendingCode: string | null }): ChangeOption[] {
  const current = plans.find((p) => p.code === currentCode);
  if (!current) return [];
  return plans
    .filter((p) => p.code !== currentCode)
    .sort(rankDiff)
    .map((plan) => ({ plan, direction: rankDiff(plan, current) > 0 ? ("upgrade" as const) : ("downgrade" as const), scheduled: plan.code === pendingCode }));
}

export const upgradeQuoteText = ({ amountPaise, plan, renewalIso, fmtMoney, fmt }: { amountPaise: number; plan: Pick<Plan, "pricePaise">; renewalIso: string | null; fmtMoney: (p: number) => string; fmt: (iso: string | null) => string }) =>
  `About ${fmtMoney(amountPaise)} today, then ${fmtMoney(plan.pricePaise)} per month from your next renewal on ${fmt(renewalIso)}. The change starts as soon as you pay.`;

export const downgradeText = ({ toName, currentName, whenIso, fmt }: { toName: string; currentName: string; whenIso: string | null; fmt: (iso: string | null) => string }) =>
  `You'll switch to ${toName} on ${fmt(whenIso)}. Until then you keep ${currentName}. No refund for the current period.`;

// ---------- cancel ----------
export function getCancelCopy({ me, canUndo, fmt }: { me: MeLike; canUndo: boolean; fmt: (iso: string | null) => string }) {
  const sub = me?.subscription ?? null;
  const title = "Cancel your subscription?";
  if (sub?.status === "incomplete") {
    return { title, body: "This cancels your unfinished checkout. You have not been charged.", keepLabel: "Keep subscription", confirmLabel: "Cancel subscription" };
  }
  if (sub?.status === "past_due" || me?.entitlement?.inGrace) {
    return { title, body: "Your access ends now. You won't be charged again. After that you can subscribe again.", keepLabel: "Keep subscription", confirmLabel: "Cancel subscription" };
  }
  const tail = canUndo ? "You can undo this any time before then." : "After that you can subscribe again.";
  return { title, body: `You keep watching until ${fmt(sub?.currentPeriodEnd ?? null)}. You won't be charged again. ${tail}`, keepLabel: "Keep subscription", confirmLabel: "Cancel subscription" };
}

/** The simulated provider can revoke a scheduled cancel; Razorpay cannot (the server refuses). Config has no flag, so mode decides. */
export const supportsUndoCancel = (mode: string | null | undefined) => mode === "simulated";

// ---------- payments ----------
const KIND_LABEL: Record<string, string> = { initial: "Subscription", renewal: "Renewal", upgrade_proration: "Plan upgrade" };

export const describePayment = (p: Pick<Payment, "kind" | "planCode">, planName?: string | null) => {
  const base = KIND_LABEL[p.kind] ?? "Payment";
  const name = planName ?? p.planCode;
  return name ? `${base}: ${name}` : base;
};

export function paymentChip(p: Pick<Payment, "status">): { label: string; tone: "good" | "bad" | "neutral" } {
  if (p.status === "captured") return { label: "Paid", tone: "good" };
  if (p.status === "failed") return { label: "Failed", tone: "bad" };
  if (p.status === "refunded") return { label: "Refunded", tone: "neutral" };
  return { label: "Pending", tone: "neutral" };
}

/** Receipts exist only for paid rows. */
export const hasReceipt = (p: Pick<Payment, "status">) => p.status === "captured";
export const receiptHref = (id: string) => `/account/billing/receipt/${encodeURIComponent(id)}`;

/** Page 1 replaces the list (a refresh); later pages append without repeating a row. */
export function mergePayments(prev: Payment[], next: { payments: Payment[]; page: number }): Payment[] {
  if (next.page <= 1) return next.payments;
  const seen = new Set(prev.map((p) => p.id));
  return [...prev, ...next.payments.filter((p) => !seen.has(p.id))];
}
