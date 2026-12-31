"use client";

import { Suspense } from "react";
import Link from "next/link";
import ExportButton from "@/components/admin/ui/ExportButton";
import DataTable, { type Column } from "@/components/admin/ui/DataTable";
import FilterBar, { type FilterField } from "@/components/admin/ui/FilterBar";
import { NoAccess, PageHeader, buttonClass } from "@/components/admin/ui";
import { ActiveToggle } from "@/components/admin/users/UserActions";
import { RoleBadge, StatusBadge } from "@/components/admin/users/badges";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { useAdminTable } from "@/hooks/useAdminTable";
import { useAsyncData } from "@/hooks/useAsyncData";
import { Skeleton } from "@/components/ui/StateViews";
import { adminApi } from "@/lib/api/adminApi";
import { formatDay } from "@/lib/admin/format";
import type { TableSpec } from "@/lib/admin/tableQuery";
import type { AdminUser } from "@/types/admin";

const SPEC: TableSpec = {
  sortable: ["createdAt", "lastLoginAt", "name", "email"],
  defaultSort: "-createdAt",
  filters: { role: ["user", "support", "admin", "superadmin"], isActive: ["true", "false"], planCode: ["basic", "standard", "premium"], from: "date", to: "date" },
};

const COLUMNS: Column<AdminUser>[] = [
  {
    key: "name", header: "Name", sortKey: "name",
    render: (u) => (
      <Link href={`/admin/users/${u.id}`} className="block hover:underline">
        <span className="block font-medium">{u.name}</span>
        <span className="block break-all text-white/50">{u.email}</span>
      </Link>
    ),
  },
  { key: "role", header: "Role", render: (u) => <RoleBadge role={u.role} /> },
  { key: "status", header: "Status", render: (u) => <StatusBadge active={u.isActive} /> },
  { key: "plan", header: "Plan", hideOnMobile: true, render: (u) => <span className="capitalize">{u.planCode ?? "—"}</span> },
  { key: "created", header: "Registered", sortKey: "createdAt", hideOnMobile: true, render: (u) => formatDay(u.createdAt) },
  { key: "login", header: "Last login", sortKey: "lastLoginAt", hideOnMobile: true, render: (u) => formatDay(u.lastLoginAt) },
];

function Users() {
  const table = useAdminTable<AdminUser>(SPEC, adminApi.users);
  const plans = useAsyncData((signal) => adminApi.plans(signal), []);
  const fields: FilterField[] = [
    { key: "role", label: "Role", options: ["user", "support", "admin", "superadmin"].map((v) => ({ value: v, label: v })) },
    { key: "isActive", label: "Status", options: [{ value: "true", label: "Active" }, { value: "false", label: "Deactivated" }] },
    { key: "planCode", label: "Plan", options: (plans.data ?? []).map((p) => ({ value: p.code, label: p.name })) },
    { key: "from", label: "Registered from", date: true },
    { key: "to", label: "to", date: true },
  ];
  return (
    <>
      <FilterBar query={table.query} fields={fields} searchLabel="Search name or email" update={table.update} reset={table.reset}>
        <ExportButton permission="exports:run" path="/admin/users/export.csv" table={table} personal />
      </FilterBar>
      <DataTable
        caption="Users"
        columns={COLUMNS}
        rowId={(u) => u.id}
        table={table}
        spec={SPEC}
        emptyTitle="No users match"
        actions={(u) => (
          <div className="flex justify-end gap-2">
            <Link href={`/admin/users/${u.id}`} className={buttonClass}>View</Link>
            <ActiveToggle user={u} onDone={table.reload} />
          </div>
        )}
      />
    </>
  );
}

export default function UsersPage() {
  const { can } = useAdminMe();
  if (!can("users:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Users" description="Accounts, roles and access. Accounts are deactivated, never deleted." />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}><Users /></Suspense>
    </>
  );
}
