"use client";

import Navbar from "@/components/Navbar";
import CheckoutModal from "@/components/billing/CheckoutModal";
import PlanCard from "@/components/billing/PlanCard";
import PlanComparison from "@/components/billing/PlanComparison";
import PricingFaq from "@/components/billing/PricingFaq";
import TestModeBadge from "@/components/billing/TestModeBadge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useToast } from "@/components/ui/Toast";
import { useAsyncData } from "@/hooks/useAsyncData";
import { useBilling } from "@/hooks/useBilling";
import { useAuth } from "@/context/Authcontext";
import { billingApi } from "@/lib/api/billingApi";
import { formatDate } from "@/lib/billing/dates";
import { getPlanAction, type PlanAction } from "@/lib/billing/planAction";
import { sortPlans } from "@/lib/billing/planDisplay";
import type { Plan } from "@/lib/billing/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

// Public header for visitors who are not logged in (the full Navbar needs a profile).
function VisitorHeader() {
  return (
    <header className="flex items-center justify-between px-4 py-4 md:px-12">
      <Link href="/" className="select-none text-2xl font-bold tracking-tighter text-red-600 md:text-3xl">NETFLIX</Link>
      <Link href="/login?next=/pricing" className="rounded bg-red-600 px-4 py-2 text-sm font-semibold hover:bg-red-700">Sign in</Link>
    </header>
  );
}

export default function PricingPage() {
  const router = useRouter();
  const toast = useToast();
  const { user, loading: authLoading } = useAuth();
  const { me, config, status, applyMutation } = useBilling();
  const [fromPlayer, setFromPlayer] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [checkoutPlan, setCheckoutPlan] = useState<Plan | null>(null);

  const plans = useAsyncData<Plan[]>(() => billingApi.getPlans(), []);

  // ?reason=watch is set by the player gate (stage 6). window.location instead of useSearchParams: no Suspense needed.
  useEffect(() => {
    setFromPlayer(new URLSearchParams(window.location.search).get("reason") === "watch");
  }, []);

  const loggedIn = Boolean(user);
  const meLoading = loggedIn && me === null && (status === "idle" || status === "loading");
  const list = sortPlans(plans.data ?? []);

  const onAction = (action: PlanAction, plan: Plan) => {
    if (busyCode) return;
    if (action.kind === "signin") {
      router.push("/login?next=/pricing"); // D54: come back here after login; nothing opens by itself
      return;
    }
    if (action.href) {
      router.push(action.href);
      return;
    }
    if (["subscribe", "continue_checkout", "switch"].includes(action.kind) && config) {
      setCheckoutPlan(plan); // opens the modal; nothing is created until the user clicks Pay inside it
      return;
    }
    // The plan-change dialog (upgrade / downgrade) arrives in stage 4.
    setBusyCode(plan.code);
    toast.info("Plan changes open in the next step of the build.");
    setBusyCode(null);
  };

  return (
    <div className="min-h-screen bg-[#141414] text-white">
      {authLoading ? (
        <div className="h-16" />
      ) : loggedIn ? (
        <Suspense fallback={<div className="h-16" />}>
          <Navbar />
        </Suspense>
      ) : (
        <VisitorHeader />
      )}

      <main className="mx-auto w-full max-w-5xl px-4 pt-24 pb-20 sm:px-6">
        <div className="text-center">
          <h1 className="text-3xl font-bold md:text-4xl">Choose your plan</h1>
          <p className="mt-2 text-white/70">Monthly plans in INR. Cancel any time.</p>
          <p className="mt-3 flex items-center justify-center gap-2 text-sm text-amber-200/90">
            <TestModeBadge /> <span>Test Mode: no real money is charged.</span>
          </p>
        </div>

        {fromPlayer && (
          <p role="status" className="mx-auto mt-6 max-w-md rounded bg-white/10 px-4 py-3 text-center text-sm">
            Subscribe to start watching.
          </p>
        )}

        <div className="mt-10">
          {plans.loading && plans.data === null ? (
            <ul aria-busy="true" aria-label="Loading plans" className="grid gap-6 md:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <li key={i} className="rounded-lg bg-white/5 p-6 ring-1 ring-white/10">
                  <Skeleton className="h-6 w-24" />
                  <Skeleton className="mt-4 h-9 w-32" />
                  <Skeleton className="mt-6 h-4 w-full" />
                  <Skeleton className="mt-2 h-4 w-3/4" />
                  <Skeleton className="mt-8 h-11 w-full" />
                </li>
              ))}
            </ul>
          ) : plans.error ? (
            <ErrorState message="We could not load the plans." onRetry={plans.reload} />
          ) : list.length === 0 ? (
            <EmptyState title="Plans are not available right now." hint="Please check back in a little while." />
          ) : (
            <ul className="grid gap-6 pt-3 md:grid-cols-3">
              {list.map((plan) => (
                <PlanCard
                  key={plan.code}
                  plan={plan}
                  busy={busyCode === plan.code}
                  action={getPlanAction({ plan, me, loggedIn, meLoading, fmt: (iso) => formatDate(iso) })}
                  onAction={onAction}
                />
              ))}
            </ul>
          )}
        </div>

        {checkoutPlan && config && (
          <CheckoutModal
            plan={checkoutPlan}
            config={config}
            request={{ kind: "subscribe", planCode: checkoutPlan.code }}
            onClose={() => setCheckoutPlan(null)}
            onSettled={(r) => {
              void applyMutation(r);
              toast.success(`You're subscribed to ${checkoutPlan.name}.`);
            }}
          />
        )}

        {list.length > 0 && <PlanComparison plans={list} />}
        <PricingFaq />
      </main>
    </div>
  );
}
