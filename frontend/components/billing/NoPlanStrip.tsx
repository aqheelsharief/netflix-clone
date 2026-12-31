"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/context/Authcontext";
import { useBilling, useEntitlement } from "@/hooks/useBilling";
import { readStripDismissed, shouldShowPlanStrip, writeStripDismissed } from "@/lib/billing/dashboardState";
import { isFullAdmin } from "@/lib/roles";

/* "Pick a plan to start watching". Dismissal lasts for the browser session only; storage is read in an effect (no hydration mismatch). */
export default function NoPlanStrip() {
  const { user } = useAuth();
  const { status } = useBilling();
  const ent = useEntitlement();
  const [dismissed, setDismissed] = useState(true); // hidden until storage has been read
  useEffect(() => setDismissed(readStripDismissed(window.sessionStorage)), []);

  const show = shouldShowPlanStrip({ loggedIn: !!user, isAdmin: isFullAdmin(user?.role), billingReady: status === "ready", allowed: ent.allowed, inGrace: ent.inGrace, dismissed });
  if (!show) return null;
  return (
    <div role="region" aria-label="Plans" className="mx-4 mt-20 flex flex-col gap-3 rounded-lg bg-white/10 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between md:mx-12">
      <p>Pick a plan to start watching.</p>
      <div className="flex gap-2">
        <Link href="/pricing" className="inline-flex min-h-11 items-center rounded bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700">View plans</Link>
        <button
          type="button"
          onClick={() => {
            writeStripDismissed(window.sessionStorage);
            setDismissed(true);
          }}
          className="min-h-11 rounded px-4 py-2 text-white/80 hover:bg-white/10"
          aria-label="Dismiss"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
