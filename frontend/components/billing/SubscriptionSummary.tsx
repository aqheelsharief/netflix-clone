"use client";
import { formatINR } from "@/lib/billing/money";
import { formatDate } from "@/lib/billing/dates";
import { qualityLabel, screensLabel } from "@/lib/billing/planDisplay";
import type { StatusChip, SummaryActions } from "@/lib/billing/dashboardState";
import type { Me } from "@/lib/billing/types";

const CHIP = {
  good: "bg-green-500/15 text-green-300 ring-green-400/30",
  neutral: "bg-white/10 text-white/80 ring-white/20",
  warning: "bg-amber-400/15 text-amber-200 ring-amber-400/30",
  muted: "bg-white/5 text-white/60 ring-white/10",
} as const;

type Props = { me: Me; chip: StatusChip; actions: SummaryActions; busy: boolean; onChangePlan: () => void; onCancel: () => void; onViewPlans: () => void };

export default function SubscriptionSummary({ me, chip, actions, busy, onChangePlan, onCancel, onViewPlans }: Props) {
  const sub = me.subscription;
  const plan = me.plan;
  const hasPlan = !!sub && !!plan && actions.changePlan.visible;
  const btn = "min-h-11 rounded px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

  // The date line depends on the state: a renewal date only means "renews" when nothing is ending.
  const dateLine = !sub
    ? null
    : sub.status === "incomplete"
      ? null
      : sub.cancelAtPeriodEnd
        ? `Ends on ${formatDate(sub.currentPeriodEnd)}`
        : sub.status === "past_due"
          ? `Access until ${formatDate(me.entitlement?.accessEndsAt ?? sub.currentPeriodEnd)}`
          : `Renews on ${formatDate(sub.currentPeriodEnd)}`;

  return (
    <section aria-labelledby="summary-h" className="rounded-lg bg-white/5 p-5 ring-1 ring-white/10 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="summary-h" className="text-xl font-semibold">{hasPlan && plan ? plan.name : "Your plan"}</h2>
        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${CHIP[chip.tone]}`}>{chip.label}</span>
      </div>

      {hasPlan && plan ? (
        <>
          <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-white/60">Price</dt><dd className="font-medium">{formatINR(plan.pricePaise)} per month</dd></div>
            {dateLine && <div><dt className="text-white/60">Billing</dt><dd className="font-medium">{dateLine}</dd></div>}
            <div><dt className="text-white/60">Screens</dt><dd className="font-medium">{screensLabel(plan.maxStreams)}</dd></div>
            <div><dt className="text-white/60">Quality</dt><dd className="font-medium">{qualityLabel(plan.maxQuality)}</dd></div>
          </dl>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={!actions.changePlan.enabled} onClick={onChangePlan} aria-describedby={actions.changePlan.reason ? "change-reason" : undefined} className={`${btn} bg-red-600 text-white hover:bg-red-700`}>
              Change plan
            </button>
            {actions.cancel.visible && (
              <button type="button" disabled={!actions.cancel.enabled} onClick={onCancel} className={`${btn} bg-white/10 text-white hover:bg-white/20`}>
                Cancel subscription
              </button>
            )}
          </div>
          {actions.changePlan.reason && <p id="change-reason" className="mt-2 text-xs text-white/60">{actions.changePlan.reason}</p>}
        </>
      ) : (
        <div className="mt-4">
          <p className="text-sm text-white/70">No plan right now. Pick one to start watching.</p>
          <button type="button" disabled={busy} onClick={onViewPlans} className={`${btn} mt-4 bg-red-600 text-white hover:bg-red-700`}>View plans</button>
        </div>
      )}
    </section>
  );
}
