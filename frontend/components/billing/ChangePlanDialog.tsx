"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useReturnFocus } from "@/hooks/useReturnFocus";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { billingApi } from "@/lib/api/billingApi";
import { describeBillingError } from "@/lib/billing/billingErrors";
import { downgradeText, getChangeOptions, upgradeQuoteText } from "@/lib/billing/dashboardState";
import { formatDate } from "@/lib/billing/dates";
import { formatINR } from "@/lib/billing/money";
import { createPlanChangeFlow, type PlanChangeFlow } from "@/lib/billing/planChangeFlow";
import { qualityLabel, screensLabel } from "@/lib/billing/planDisplay";
import type { Me, Plan, Subscription } from "@/lib/billing/types";

type Props = {
  plans: Plan[];
  me: Me;
  onClose: () => void;
  /** Upgrade: the dashboard opens checkout (order mode) for this plan. */
  onUpgrade: (plan: Plan) => void;
  onDowngraded: (r: { subscription: Subscription }) => void;
  /** Already picked on the pricing page: skip the list and go straight to the review step. */
  initial?: { plan: Plan; direction: "upgrade" | "downgrade" };
};

export default function ChangePlanDialog(props: Props) {
  useReturnFocus();
  const doneRef = useRef(props.onDowngraded);
  doneRef.current = props.onDowngraded;
  const initialRef = useRef(props.initial);
  const [flow, setFlow] = useState<PlanChangeFlow | null>(null);
  useEffect(() => {
    const f = createPlanChangeFlow({ api: billingApi, describeError: (e) => describeBillingError(e), onDowngraded: (r) => doneRef.current(r) });
    if (initialRef.current) void f.select(initialRef.current.plan, initialRef.current.direction);
    setFlow(f);
    return () => f.destroy();
  }, []);
  return flow ? <View {...props} flow={flow} /> : null;
}

const btn = "min-h-11 rounded px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

function View({ plans, me, onClose, onUpgrade, flow }: Props & { flow: PlanChangeFlow }) {
  const s = useSyncExternalStore(flow.subscribe, flow.getState, flow.getState);
  const options = getChangeOptions({ plans, currentCode: me.subscription?.planCode ?? null, pendingCode: me.subscription?.pendingPlanCode ?? null });
  const fmtDate = (iso: string | null) => formatDate(iso);
  const periodEnd = me.subscription?.currentPeriodEnd ?? null;
  const close = () => flow.canClose() && onClose();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), [s.step]);

  return (
    <Dialog open onOpenChange={(next: boolean) => !next && close()}>
      <DialogContent showCloseButton={false} className="bg-[#181818] text-white sm:max-w-lg">
        <DialogHeader>
          <DialogTitle ref={headingRef} tabIndex={-1} className="text-lg outline-none">
            {s.step === "choose" ? "Change plan" : s.step === "error" ? (s.error?.title ?? "Something went wrong") : s.step === "done" ? "Change scheduled" : `Switch to ${s.plan?.name ?? ""}`}
          </DialogTitle>
          <DialogDescription className="text-white/70">
            {s.step === "choose" ? `You are on ${me.plan?.name ?? "your plan"}.` : "Review the change before you confirm."}
          </DialogDescription>
        </DialogHeader>

        <div aria-live="polite">
          {s.step === "choose" && (
            <ul className="space-y-2">
              {options.map(({ plan, direction, scheduled }) => (
                <li key={plan.code} className="flex flex-col gap-3 rounded-lg bg-white/5 p-4 ring-1 ring-white/10 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-semibold">{plan.name} <span className="font-normal text-white/60">{formatINR(plan.pricePaise)} per month</span></p>
                    <p className="text-sm text-white/60">{screensLabel(plan.maxStreams)} · {qualityLabel(plan.maxQuality)}</p>
                  </div>
                  <button type="button" disabled={scheduled} onClick={() => void flow.select(plan, direction)} className={`${btn} bg-white/15 hover:bg-white/25`}>
                    {scheduled ? "Scheduled" : direction === "upgrade" ? "Upgrade" : "Downgrade"}
                  </button>
                </li>
              ))}
              {options.length === 0 && <li className="text-sm text-white/70">There are no other plans to switch to.</li>}
            </ul>
          )}
          {s.step === "quoting" && <p className="text-sm text-white/80" aria-busy="true">Working out the price…</p>}
          {s.step === "quote" && s.quote && s.plan && (
            <p className="text-sm text-white/90">
              {upgradeQuoteText({ amountPaise: s.quote.amountPaise, plan: s.plan, renewalIso: periodEnd, fmtMoney: formatINR, fmt: fmtDate })}
            </p>
          )}
          {s.step === "confirm_downgrade" && s.plan && (
            <p className="text-sm text-white/90">
              {downgradeText({ toName: s.plan.name, currentName: me.plan?.name ?? "your current plan", whenIso: me.subscription?.currentPeriodEnd ?? null, fmt: fmtDate })}
            </p>
          )}
          {s.step === "submitting" && <p className="text-sm text-white/80" aria-busy="true">Scheduling your change…</p>}
          {s.step === "done" && <p className="text-sm text-white/90">Done. Your billing page shows the scheduled change.</p>}
          {s.step === "error" && <p role="alert" className="text-sm text-red-300">{s.error?.message}</p>}
        </div>

        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {/* The safe button (Close / Back) comes first in the DOM, so it is the default focus target after the heading. */}
          {s.step === "choose" && <button type="button" autoFocus onClick={close} className={`${btn} bg-white/20 hover:bg-white/30`}>Close</button>}
          {(s.step === "quote" || s.step === "confirm_downgrade" || s.step === "error") && (
            <button type="button" autoFocus onClick={flow.back} className={`${btn} bg-white/20 hover:bg-white/30`}>Back</button>
          )}
          {s.step === "done" && <button type="button" autoFocus onClick={onClose} className={`${btn} bg-white/20 hover:bg-white/30`}>Close</button>}
          {s.step === "quote" && s.plan && <button type="button" onClick={() => onUpgrade(s.plan!)} className={`${btn} bg-red-600 text-white hover:bg-red-700`}>Continue to payment</button>}
          {s.step === "confirm_downgrade" && <button type="button" onClick={() => void flow.confirmDowngrade()} className={`${btn} bg-red-600 text-white hover:bg-red-700`}>Confirm downgrade</button>}
          {(s.step === "quoting" || s.step === "submitting") && <button type="button" disabled className={`${btn} bg-white/10`}>Working…</button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
