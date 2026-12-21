"use client";
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "@/context/Authcontext";
import { billingApi } from "@/lib/api/billingApi";
import { createBillingStore, type BillingState, type BillingStore, type MutationResult } from "@/lib/billing/billingStore";

type BillingContextValue = BillingState & {
  refresh: () => Promise<void>;
  /** Call after any billing mutation, with the mutation's response if it has one. */
  applyMutation: (result?: MutationResult) => Promise<void>;
  startPolling: BillingStore["startPolling"];
};

const BillingContext = createContext<BillingContextValue | null>(null);

// Logged-out users trigger no billing calls (no 401 loops): the store only starts once there is a user.
export function BillingProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth() as { user: { _id?: string; id?: string; email?: string } | null };
  const [store] = useState(() => createBillingStore({ api: billingApi }));
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const userKey = user ? (user._id ?? user.id ?? user.email ?? "user") : null;

  // Start for a user, stop (and forget) on logout or when another account logs in.
  useEffect(() => {
    if (!userKey) return;
    void store.start();
    return () => store.stop();
  }, [store, userKey]);

  // Back on the tab: refresh (the store allows this at most once per 30 s).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void store.onFocus();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [store]);

  const value = useMemo<BillingContextValue>(
    () => ({ ...state, refresh: store.refresh, applyMutation: store.applyMutation, startPolling: store.startPolling }),
    [state, store],
  );
  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}

export function useBillingContext(): BillingContextValue {
  const ctx = useContext(BillingContext);
  if (!ctx) throw new Error("useBilling must be used within a BillingProvider");
  return ctx;
}
