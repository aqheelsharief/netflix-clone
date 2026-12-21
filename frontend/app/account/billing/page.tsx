"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import AccountShell from "@/components/account/AccountShell";
import ActiveStreamsCard from "@/components/billing/ActiveStreamsCard";
import CancelDialog from "@/components/billing/CancelDialog";
import ChangePlanDialog from "@/components/billing/ChangePlanDialog";
import CheckoutModal from "@/components/billing/CheckoutModal";
import DevToolsPanel from "@/components/billing/dev/DevToolsPanel";
import PaymentsTable from "@/components/billing/PaymentsTable";
import StatusBanner from "@/components/billing/StatusBanner";
import SubscriptionSummary from "@/components/billing/SubscriptionSummary";
import TestModeBadge from "@/components/billing/TestModeBadge";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useToast } from "@/components/ui/Toast";
import { useAsyncData } from "@/hooks/useAsyncData";
import { useBilling, useBillingPolling } from "@/hooks/useBilling";
import { usePayments } from "@/hooks/usePayments";
import { billingApi } from "@/lib/api/billingApi";
import { describeBillingError } from "@/lib/billing/billingErrors";
import { getCancelCopy, getStatusBanner, getStatusChip, getSummaryActions, supportsUndoCancel, type BannerAction } from "@/lib/billing/dashboardState";
import { formatDate } from "@/lib/billing/dates";
import type { Entitlement, Plan, Subscription } from "@/lib/billing/types";

type Settled = { subscription: Subscription | null; entitlement?: Entitlement | null };

export default function BillingPage() {
  const router = useRouter();
  const toast = useToast();
  const { me, config, status, refresh, applyMutation } = useBilling();
  useBillingPolling(60_000);

  const plans = useAsyncData<Plan[]>(() => billingApi.getPlans(), []);
  const payments = usePayments();
  const [streamsToken, setStreamsToken] = useState(0);
  const [announce, setAnnounce] = useState("");
  const [busy, setBusy] = useState(false); // a banner/inline request is running
  const [dialog, setDialog] = useState<null | "change" | "cancel">(null);
  const [checkout, setCheckout] = useState<null | { plan: Plan; kind: "subscribe" | "upgrade" }>(null);

  const canUndo = supportsUndoCancel(config?.mode);
  const fmt = (iso: string | null) => formatDate(iso);
  const planNames = useMemo(() => Object.fromEntries((plans.data ?? []).map((p) => [p.code, p.name])), [plans.data]);

  // After any mutation: refresh me, payments, streams, then say what happened in the live region.
  const afterChange = async (message: string, settled?: Settled) => {
    setAnnounce(message);
    await applyMutation(settled);
    void payments.reload();
    setStreamsToken((n) => n + 1);
  };

  const run = async (okMessage: string, fn: () => Promise<{ subscription: Subscription }>) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fn();
      toast.success(okMessage);
      await afterChange(okMessage, { subscription: r.subscription });
    } catch (e) {
      const v = describeBillingError(e);
      toast.error(v.message);
      setAnnounce(v.message);
    } finally {
      setBusy(false);
    }
  };

  const onBannerAction = (kind: BannerAction) => {
    if (kind === "view_plans") router.push("/pricing");
    else if (kind === "continue_checkout" && me?.plan) setCheckout({ plan: me.plan, kind: "subscribe" });
    else if (kind === "undo_cancel") void run("Cancellation undone. Your plan will renew.", () => billingApi.undoCancel());
    else if (kind === "cancel_change") void run("Scheduled change cancelled.", () => billingApi.cancelDowngrade());
  };

  const content = () => {
    if (me === null && (status === "idle" || status === "loading")) {
      return (
        <div aria-busy="true" aria-label="Loading your plan" className="space-y-3">
          <Skeleton className="h-8 w-48" /><Skeleton className="h-32 w-full" />
        </div>
      );
    }
    if (me === null) return <ErrorState message="We could not load your billing details." onRetry={() => void refresh()} />;

    const banner = getStatusBanner({ me, fmt, canUndoCancel: canUndo });
    const chip = getStatusChip(me);
    const actions = getSummaryActions({ me, busy, canUndoCancel: canUndo });
    return (
      <>
        <StatusBanner banner={banner} busy={busy} onAction={onBannerAction} />
        <SubscriptionSummary me={me} chip={chip} actions={actions} busy={busy} onChangePlan={() => setDialog("change")} onCancel={() => setDialog("cancel")} onViewPlans={() => router.push("/pricing")} />

        {dialog === "change" && (
          plans.data ? (
            <ChangePlanDialog
              plans={plans.data}
              me={me}
              onClose={() => setDialog(null)}
              onUpgrade={(plan) => { setDialog(null); setCheckout({ plan, kind: "upgrade" }); }}
              onDowngraded={(r) => { toast.success("Plan change scheduled."); void afterChange("Plan change scheduled.", { subscription: r.subscription }); }}
            />
          ) : null
        )}
        {dialog === "cancel" && (
          <CancelDialog
            copy={getCancelCopy({ me, canUndo, fmt })}
            onClose={() => setDialog(null)}
            onDone={(r) => {
              setDialog(null);
              toast.success("Subscription cancelled.");
              void afterChange("Subscription cancelled.", { subscription: r.subscription });
            }}
          />
        )}
        {checkout && config && (
          <CheckoutModal
            plan={checkout.plan}
            config={config}
            request={{ kind: checkout.kind, planCode: checkout.plan.code }}
            onClose={() => setCheckout(null)}
            onSettled={(r) => {
              const msg = checkout.kind === "upgrade" ? `Plan changed to ${checkout.plan.name}.` : `You're subscribed to ${checkout.plan.name}.`;
              toast.success(msg);
              void afterChange(msg, r);
            }}
          />
        )}
      </>
    );
  };

  return (
    <AccountShell title="Billing" subtitle="Your plan, payments and who is watching." backHref="/account" backLabel="Account">
      <p className="mb-6 flex items-center gap-2 text-sm text-amber-200/90"><TestModeBadge /> <span>Test Mode: no real money is charged.</span></p>
      <div role="status" aria-live="polite" className="sr-only">{announce}</div>

      {content()}
      <ActiveStreamsCard reloadToken={streamsToken} />
      <PaymentsTable
        items={payments.items}
        loading={payments.loading}
        loadingMore={payments.loadingMore}
        error={payments.error}
        hasMore={payments.hasMore}
        planNames={planNames}
        onRetry={() => void payments.reload()}
        onLoadMore={() => void payments.loadMore()}
      />
      {config?.simulateEnabled && <DevToolsPanel onChanged={(m) => void afterChange(m)} />}
      <p className="mt-10 text-center text-xs text-white/50">Test Mode: no real money is charged.</p>
    </AccountShell>
  );
}
