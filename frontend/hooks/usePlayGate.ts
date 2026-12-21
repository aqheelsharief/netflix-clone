"use client";
import { useAuth } from "@/context/Authcontext";
import { useEntitlement } from "@/hooks/useBilling";
import { getPlayGate } from "@/lib/billing/playGate";

/** What a play button should say and where it goes. Browsing is never gated; only the play action. */
export function usePlayGate() {
  const { user } = useAuth();
  const entitlement = useEntitlement();
  return getPlayGate({ entitlement, isAdmin: user?.role === "admin" });
}
