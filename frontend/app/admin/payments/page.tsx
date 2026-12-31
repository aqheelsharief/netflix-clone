"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Badge, NoAccess, PageHeader, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import DataTable, { type Column } from "@/components/admin/ui/DataTable";
import ExportButton from "@/components/admin/ui/ExportButton";
import FilterBar, { type FilterField } from "@/components/admin/ui/FilterBar";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { Skeleton } from "@/components/ui/StateViews";
import { useAdminTable } from "@/hooks/useAdminTable";
import { adminApi } from "@/lib/api/adminApi";
import { formatDateTime, formatDay, formatPaise } from "@/lib/admin/format";
import type { TableSpec } from "@/lib/admin/tableQuery";
import type { PaymentRow, SubscriptionRow } from "@/types/admin";

const PLANS = ["basic", "standard", "premium"];
const PAYMENT_STATUSES = ["created", "authorized", "captured", "failed", "refunded"];
const SUBSCRIPTION_STATUSES = ["incomplete", "active", "past_due", "canceled", "expired"];
const TONE: Record<string, "green" | "red" | "amber" | "grey"> = { captured: "green", active: "green", failed: "red", refunded: "amber", past_due: "amber" };

const PAYMENTS: TableSpec = { sortable: ["createdAt", "amountPaise"], defaultSort: "-createdAt", filters: { status: PAYMENT_STATUSES, planCode: PLANS, from: "date", to: "date" } };
const SUBSCRIPTIONS: TableSpec = { sortable: ["createdAt", "currentPeriodEnd"], defaultSort: "-createdAt", filters: { status: SUBSCRIPTION_STATUSES, planCode: PLANS, from: "date", to: "date" } };

const options = (values: string[]) => values.map((v) => ({ value: v, label: v.replace("_", " ") }));
const fields = (statuses: string[]): FilterField[] => [
  { key: "status", label: "Status", options: options(statuses) },
  { key: "planCode", label: "Plan", options: options(PLANS) },
  { key: "from", label: "From", date: true },
  { key: "to", label: "to", date: true },
];

function Owner({ user }: { user: PaymentRow["user"] }) {
  const { can } = useAdminMe();
  if (!user) return <span className="text-white/50">Unknown account</span>;
  const body = <><span className="block font-medium">{user.name}</span><span className="block break-all text-white/50">{user.email}</span></>;
  return can("users:read") ? <Link href={`/admin/users/${user.id}`} className="block hover:underline">{body}</Link> : <span>{body}</span>;
}
const status = (value: string) => <Badge tone={TONE[value] ?? "grey"}>{value.replace("_", " ")}</Badge>;
const mode = (provider: string) => <Badge tone={provider === "simulated" ? "blue" : "grey"}>{provider === "simulated" ? "Simulated" : "Razorpay"}</Badge>;
const plan = (code: string) => <span className="capitalize">{code}</span>;

const PAYMENT_COLUMNS: Column<PaymentRow>[] = [
  { key: "user", header: "User", render: (p) => <Owner user={p.user} /> },
  { key: "date", header: "Date", sortKey: "createdAt", render: (p) => formatDateTime(p.createdAt) },
  { key: "plan", header: "Plan", render: (p) => plan(p.planCode) },
  { key: "amount", header: "Amount", sortKey: "amountPaise", render: (p) => formatPaise(p.amountPaise) },
  { key: "status", header: "Status", render: (p) => status(p.status) },
  { key: "mode", header: "Mode", render: (p) => mode(p.provider) },
  { key: "failure", header: "Failure reason", hideOnMobile: true, render: (p) => p.failureCode ?? "—" },
];
const SUBSCRIPTION_COLUMNS: Column<SubscriptionRow>[] = [
  { key: "user", header: "User", render: (s) => <Owner user={s.user} /> },
  { key: "plan", header: "Plan", render: (s) => plan(s.planCode) },
  { key: "price", header: "Price", render: (s) => formatPaise(s.priceSnapshotPaise) },
  { key: "status", header: "Status", render: (s) => status(s.status) },
  { key: "started", header: "Started", sortKey: "createdAt", hideOnMobile: true, render: (s) => formatDay(s.createdAt) },
  { key: "ends", header: "Period ends", sortKey: "currentPeriodEnd", render: (s) => formatDay(s.currentPeriodEnd) },
  { key: "cancel", header: "Cancels at end", hideOnMobile: true, render: (s) => (s.cancelAtPeriodEnd ? "Yes" : "—") },
  { key: "mode", header: "Mode", hideOnMobile: true, render: (s) => mode(s.provider) },
];

function Payments() {
  const table = useAdminTable<PaymentRow>(PAYMENTS, adminApi.payments);
  return (
    <>
      <FilterBar query={table.query} fields={fields(PAYMENT_STATUSES)} searchLabel="Search receipt number" update={table.update} reset={table.reset}>
        <ExportButton permission="exports:run" path="/admin/payments/export.csv" table={table} personal />
      </FilterBar>
      <DataTable caption="Payments" columns={PAYMENT_COLUMNS} rowId={(p) => p.id} table={table} spec={PAYMENTS} emptyTitle="No payments" />
    </>
  );
}

function Subscriptions() {
  const table = useAdminTable<SubscriptionRow>(SUBSCRIPTIONS, adminApi.subscriptions);
  return (
    <>
      <FilterBar query={table.query} fields={fields(SUBSCRIPTION_STATUSES)} update={table.update} reset={table.reset} />
      <DataTable caption="Subscriptions" columns={SUBSCRIPTION_COLUMNS} rowId={(s) => s.id} table={table} spec={SUBSCRIPTIONS} emptyTitle="No subscriptions" />
    </>
  );
}

function Tabs() {
  const router = useRouter();
  const pathname = usePathname();
  const subscriptions = useSearchParams().get("tab") === "subscriptions";
  return (
    <>
      <div className="mb-4 flex gap-2">
        {[false, true].map((second) => (
          // switching tab drops the other tab's filters
          <button key={String(second)} type="button" aria-pressed={subscriptions === second} className={subscriptions === second ? dangerButtonClass : buttonClass} onClick={() => router.replace(second ? `${pathname}?tab=subscriptions` : pathname)}>
            {second ? "Subscriptions" : "Payments"}
          </button>
        ))}
      </div>
      {subscriptions ? <Subscriptions /> : <Payments />}
    </>
  );
}

export default function PaymentsPage() {
  const { can } = useAdminMe();
  if (!can("billing:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Payments" description="Read-only: there is no refund, retry or charge control." />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}><Tabs /></Suspense>
    </>
  );
}
