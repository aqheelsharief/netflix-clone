"use client";
import { useState } from "react";
import TestModeBadge from "@/components/billing/TestModeBadge";
import { formatINR } from "@/lib/billing/money";

type Props = {
  planName: string;
  amountPaise: number;
  busy: boolean;
  /** Developer options only exist when GET /billing/config says simulateEnabled. */
  showDeveloperOptions: boolean;
  onPay: (outcome: "success" | "failure", webhook: "now" | "delayed" | "never") => void;
  onCancel: () => void;
};

const WEBHOOK_CHOICES = [
  { value: "now", label: "Immediately" },
  { value: "delayed", label: "After 2 seconds" },
  { value: "never", label: "Never" },
] as const;

/* A plain fake payment window for Test Mode. Same job as Razorpay's window: hands back "paid" or "failed". */
export default function SimulatedCheckout({ planName, amountPaise, busy, showDeveloperOptions, onPay, onCancel }: Props) {
  const [webhook, setWebhook] = useState<"now" | "delayed" | "never">("now");
  const btn = "min-h-11 rounded px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
  return (
    <div className="mt-4 overflow-hidden rounded-lg ring-1 ring-white/15">
      <div className="flex items-center justify-between bg-amber-400/15 px-4 py-2">
        <span className="text-sm font-semibold text-amber-200">Test payment window</span>
        <TestModeBadge />
      </div>
      <div className="space-y-4 p-4">
        <p className="text-sm text-white/80">
          {planName}: <span className="font-semibold text-white">{formatINR(amountPaise)}</span>
        </p>
        <p className="text-xs text-white/60">No real card is used and no real money moves.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" disabled={busy} onClick={() => onPay("success", webhook)} className={`${btn} bg-red-600 text-white hover:bg-red-700`}>
            {busy ? "Working…" : "Pay successfully"}
          </button>
          <button type="button" disabled={busy} onClick={() => onPay("failure", webhook)} className={`${btn} bg-white/10 text-white hover:bg-white/20`}>
            Simulate failed payment
          </button>
          <button type="button" disabled={busy} onClick={onCancel} className={`${btn} text-white/80 hover:bg-white/10`}>
            Close
          </button>
        </div>
        {showDeveloperOptions && (
          <details className="rounded bg-white/5 p-3 text-sm">
            <summary className="cursor-pointer font-medium text-white/80">Developer options</summary>
            <fieldset className="mt-3" disabled={busy}>
              <legend className="text-xs text-white/60">Send the payment webhook</legend>
              <div className="mt-2 flex flex-wrap gap-4">
                {WEBHOOK_CHOICES.map((c) => (
                  <label key={c.value} className="flex items-center gap-2">
                    <input type="radio" name="sim-webhook" value={c.value} checked={webhook === c.value} onChange={() => setWebhook(c.value)} />
                    {c.label}
                  </label>
                ))}
              </div>
            </fieldset>
          </details>
        )}
      </div>
    </div>
  );
}
