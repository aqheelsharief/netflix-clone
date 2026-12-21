"use client";
import Link from "next/link";
import { Check } from "lucide-react";
import { formatINR } from "@/lib/billing/money";
import { isMostPopular, qualityLabel, screensLabel } from "@/lib/billing/planDisplay";
import type { PlanAction } from "@/lib/billing/planAction";
import type { Plan } from "@/lib/billing/types";

type Props = {
  plan: Plan;
  action: PlanAction;
  /** Disabled while the click is being handled, so a double click does nothing. */
  busy?: boolean;
  onAction: (action: PlanAction, plan: Plan) => void;
};

const base = "mt-6 inline-flex min-h-11 w-full items-center justify-center rounded px-4 py-2 text-center text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const enabled = `${base} bg-red-600 text-white hover:bg-red-700`;
const disabledCls = `${base} cursor-not-allowed bg-white/10 text-white/60`;

export default function PlanCard({ plan, action, busy = false, onAction }: Props) {
  const popular = isMostPopular(plan);
  const isCurrent = action.kind === "current" || action.kind === "current_ending";
  const headingId = `plan-${plan.code}`;

  return (
    <li
      aria-labelledby={headingId}
      className={`relative flex flex-col rounded-lg bg-white/5 p-6 ring-1 ${popular ? "ring-2 ring-red-500" : "ring-white/10"}`}
    >
      {popular && (
        <span className="absolute -top-3 left-6 rounded-full bg-red-600 px-3 py-0.5 text-xs font-semibold text-white">Most popular</span>
      )}
      <h2 id={headingId} className="text-xl font-bold">{plan.name}</h2>
      <p className="mt-3 text-white">
        <span className="text-3xl font-bold">{formatINR(plan.pricePaise)}</span>
        <span className="text-white/60"> / month</span>
      </p>

      <ul className="mt-5 space-y-2 text-sm text-white/80">
        <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-green-400" aria-hidden />{screensLabel(plan.maxStreams)}</li>
        <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-green-400" aria-hidden />{qualityLabel(plan.maxQuality)}</li>
        {plan.features.map((f) => (
          <li key={f} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-green-400" aria-hidden />{f}</li>
        ))}
      </ul>

      <div className="mt-auto">
        {action.href && !action.disabled ? (
          <Link href={action.href} className={enabled}>{action.label}</Link>
        ) : (
          <button
            type="button"
            disabled={action.disabled || busy}
            aria-disabled={action.disabled || busy}
            onClick={() => onAction(action, plan)}
            className={action.disabled || busy ? disabledCls : enabled}
          >
            {action.label}
          </button>
        )}
        {action.hint && <p className="mt-2 text-center text-xs text-white/60">{action.hint}</p>}
        {isCurrent && <span className="sr-only">This is your current plan</span>}
      </div>
    </li>
  );
}
