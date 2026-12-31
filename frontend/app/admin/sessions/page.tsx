"use client";

import { Suspense } from "react";
import DataTable, { type Column } from "@/components/admin/ui/DataTable";
import FilterBar, { type FilterField } from "@/components/admin/ui/FilterBar";
import { Badge, NoAccess, PageHeader } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { useAdminTable } from "@/hooks/useAdminTable";
import { Skeleton } from "@/components/ui/StateViews";
import { adminApi } from "@/lib/api/adminApi";
import { formatDateTime } from "@/lib/admin/format";
import type { TableSpec } from "@/lib/admin/tableQuery";
import type { LoginRow } from "@/types/admin";

const SPEC: TableSpec = { sortable: ["at"], defaultSort: "-at", filters: { success: ["true", "false"], from: "date", to: "date" } };

const FIELDS: FilterField[] = [
  { key: "success", label: "Outcome", options: [{ value: "true", label: "Success" }, { value: "false", label: "Failed" }] },
  { key: "from", label: "From", date: true },
  { key: "to", label: "To", date: true },
];

const COLUMNS: Column<LoginRow>[] = [
  { key: "at", header: "Time", sortKey: "at", render: (r) => formatDateTime(r.at) },
  { key: "outcome", header: "Outcome", render: (r) => <Badge tone={r.success ? "green" : "red"}>{r.success ? "Success" : "Failed"}</Badge> },
  { key: "email", header: "Email", render: (r) => <span className="break-all">{r.email ?? "—"}</span> },
  { key: "device", header: "Device", render: (r) => r.deviceLabel },
  { key: "ip", header: "IP (masked)", render: (r) => r.ipMasked },
];

function Activity() {
  const { can } = useAdminMe();
  const table = useAdminTable<LoginRow>(SPEC, adminApi.loginActivity);
  // The API leaves the email out for support, so the column goes too.
  const columns = can("users:write") ? COLUMNS : COLUMNS.filter((c) => c.key !== "email");
  return (
    <>
      <FilterBar query={table.query} fields={FIELDS} update={table.update} reset={table.reset} />
      <DataTable caption="Login activity" columns={columns} rowId={(r) => r.id} table={table} spec={SPEC} emptyTitle="No sign-in attempts yet" />
    </>
  );
}

export default function LoginActivityPage() {
  const { can } = useAdminMe();
  if (!can("users:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Login activity" description="Sign-in attempts from the last 90 days. IP addresses are masked." />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}><Activity /></Suspense>
    </>
  );
}
