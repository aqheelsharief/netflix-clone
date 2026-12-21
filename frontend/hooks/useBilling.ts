"use client";
import { useEffect } from "react";
import { useBillingContext } from "@/context/BillingContext";
import { selectEntitlement, type EntitlementView } from "@/lib/billing/billingStore";

/** { config, me, status, error, refresh, applyMutation } */
export function useBilling() {
  return useBillingContext();
}

/** { allowed, inGrace, planCode, maxStreams, maxQuality, accessEndsAt, loading }. canStream is simply `allowed`. */
export function useEntitlement(): EntitlementView {
  const { me, status } = useBillingContext();
  return selectEntitlement({ me, status });
}

/** Reload /me every `ms` while the calling screen is mounted (the dashboard uses 60 s). */
export function useBillingPolling(ms = 60_000) {
  const { startPolling } = useBillingContext();
  useEffect(() => startPolling(ms), [startPolling, ms]);
}
