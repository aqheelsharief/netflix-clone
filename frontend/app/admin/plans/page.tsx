"use client";

import { useState } from "react";
import PlanDialog from "@/components/admin/billing/PlanDialog";
import { Allowed, Badge, NoAccess, PageHeader, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import TypedConfirmDialog from "@/components/admin/ui/TypedConfirmDialog";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAdminAction } from "@/hooks/useAdminAction";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError } from "@/lib/admin/errors";
import { formatCount, formatPaise } from "@/lib/admin/format";
import type { AdminPlan } from "@/types/admin";

export default function PlansPage() {
  const { can } = useAdminMe();
  const { data, error, reload } = useAsyncData((signal) => adminApi.plans(signal), [], { enabled: can("plans:read") });
  const [editing, setEditing] = useState<AdminPlan | null>(null);
  const [toggling, setToggling] = useState<AdminPlan | null>(null);
  const action = useAdminAction();
  if (!can("plans:read")) return <NoAccess />;

  const toggle = () =>
    toggling && action.run(() => adminApi.setPlanActive(toggling.code, !toggling.active), () => {
      setToggling(null);
      reload();
    });

  return (
    <>
      <PageHeader title="Plans" description="The three plans are fixed. They can be edited or disabled, never deleted." />
      {error ? <ErrorState message={describeError(error)} onRetry={reload} /> : !data ? <Skeleton className="h-64 w-full" /> : (
        <ul className="grid gap-4 md:grid-cols-3">
          {data.map((plan) => (
            <li key={plan.code} className="flex flex-col rounded-lg border border-white/10 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{plan.name}</h2>
                <Badge tone={plan.active ? "green" : "grey"}>{plan.active ? "Active" : "Disabled"}</Badge>
              </div>
              <p className="mt-2 text-2xl font-bold">{formatPaise(plan.pricePaise)}<span className="text-sm font-normal text-white/50"> / month</span></p>
              <p className="text-sm text-white/60">{plan.maxStreams} screen(s) · {plan.maxQuality}p · {formatCount(plan.subscriberCount)} subscriber(s)</p>
              <ul className="my-3 flex-1 list-disc pl-5 text-sm text-white/70">{plan.features.map((f, i) => <li key={i}>{f}</li>)}</ul>
              <Allowed permission="plans:write">
                <div className="flex gap-2">
                  <button type="button" className={buttonClass} onClick={() => setEditing(plan)}>Edit</button>
                  <button type="button" className={plan.active ? dangerButtonClass : buttonClass} onClick={() => setToggling(plan)}>{plan.active ? "Disable" : "Enable"}</button>
                </div>
              </Allowed>
            </li>
          ))}
        </ul>
      )}
      {editing && <PlanDialog plan={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {toggling?.active && (
        <TypedConfirmDialog
          open
          title={`Disable ${toggling.name}?`}
          description={`Nobody new can buy it. ${toggling.subscriberCount} current subscriber(s) keep it.`}
          expectedText={toggling.name}
          confirmLabel="Disable plan"
          pending={action.pending}
          onCancel={() => setToggling(null)}
          onConfirm={toggle}
        />
      )}
      <ConfirmDialog open={!!toggling && !toggling.active} title={`Enable ${toggling?.name}?`} description="It becomes available to buy again." confirmLabel="Enable" loading={action.pending} onCancel={() => setToggling(null)} onConfirm={toggle} />
    </>
  );
}
