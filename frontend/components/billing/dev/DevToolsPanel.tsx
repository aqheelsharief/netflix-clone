"use client";
import { useState } from "react";
import { billingDevApi } from "@/lib/api/billingDevApi";
import { describeBillingError } from "@/lib/billing/billingErrors";

/*
| Simulation tools (development only). Rendered by the dashboard ONLY when GET /billing/config says simulateEnabled.
| This is the only user-facing file that imports billingDevApi besides the checkout's simulated dialog.
*/
export default function DevToolsPanel({ onChanged }: { onChanged: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState(30);
  const [error, setError] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged(`${label}: done.`);
    } catch (e) {
      setError(describeBillingError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const btn = "min-h-11 rounded bg-white/10 px-3 py-2 text-sm font-medium hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50";
  const clamped = Math.min(60, Math.max(1, Math.round(days) || 1));

  return (
    <details className="mt-8 rounded-lg bg-white/5 p-4 ring-1 ring-white/10">
      <summary className="cursor-pointer text-sm font-semibold text-white/80">Simulation tools (development only)</summary>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={btn} onClick={() => run("Renewal success", () => billingDevApi.simulateRenewal("success"))}>Renewal success</button>
        <button type="button" disabled={busy} className={btn} onClick={() => run("Renewal failure", () => billingDevApi.simulateRenewal("failure"))}>Renewal failure</button>
        <button type="button" disabled={busy} className={btn} onClick={() => run("Provider cancel", () => billingDevApi.simulateCancel())}>Provider cancel</button>
        <button type="button" disabled={busy} className={btn} onClick={() => run("Gateway gives up", () => billingDevApi.simulateHalt())}>Gateway gives up</button>
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="block text-white/60">Advance time (days, 1 to 60)</span>
          <input type="number" min={1} max={60} value={days} disabled={busy} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 w-24 rounded bg-black/40 px-2 py-2 ring-1 ring-white/20" />
        </label>
        <button type="button" disabled={busy} className={btn} onClick={() => run(`Advanced ${clamped} days`, () => billingDevApi.simulateAdvance(clamped))}>Advance</button>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </details>
  );
}
