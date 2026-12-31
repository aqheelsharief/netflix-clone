"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { Badge, NoAccess, PageHeader, buttonClass } from "@/components/admin/ui";
import DataTable, { type Column } from "@/components/admin/ui/DataTable";
import ExportButton from "@/components/admin/ui/ExportButton";
import FilterBar, { type FilterField } from "@/components/admin/ui/FilterBar";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Skeleton } from "@/components/ui/StateViews";
import { useAdminTable } from "@/hooks/useAdminTable";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { formatDateTime } from "@/lib/admin/format";
import type { TableSpec } from "@/lib/admin/tableQuery";
import type { AuditRow } from "@/types/admin";

const RESULTS = ["success", "failure", "partial"];
const PAGES: Record<string, string> = { user: "users", movie: "movies", series: "series" };

const SPEC: TableSpec = { sortable: ["createdAt", "action"], defaultSort: "-createdAt", filters: { action: "text", result: RESULTS, targetType: "text", targetId: "text", actor: "id", from: "date", to: "date" } };

function Target({ row }: { row: AuditRow }) {
  const label = row.targetLabel || row.targetId || "—";
  const page = PAGES[row.targetType];
  return (
    <span className="break-all">
      {row.targetType && <span className="mr-1 text-white/50">{row.targetType}:</span>}
      {page && /^[a-f\d]{24}$/i.test(row.targetId) ? <Link href={`/admin/${page}/${row.targetId}`} className="underline">{label}</Link> : label}
    </span>
  );
}

const COLUMNS: Column<AuditRow>[] = [
  { key: "action", header: "Action", sortKey: "action", render: (r) => <code className="text-sm">{r.action}</code> },
  { key: "time", header: "Time", sortKey: "createdAt", render: (r) => <span title={r.createdAt}>{formatDateTime(r.createdAt)}</span> },
  { key: "actor", header: "Actor", render: (r) => <span className="break-all">{r.actorEmail} <Badge>{r.actorRole}</Badge></span> },
  { key: "target", header: "Target", render: (r) => <Target row={r} /> },
  { key: "result", header: "Result", render: (r) => <Badge tone={r.result === "success" ? "green" : r.result === "failure" ? "red" : "amber"}>{r.result}</Badge> },
  { key: "ip", header: "IP (masked)", hideOnMobile: true, render: (r) => r.ipMasked },
];

function Audit() {
  // The action list comes from the server, so the filter accepts whatever it knows.
  const actions = useAsyncData((signal) => adminApi.auditActions(signal), []);
  const table = useAdminTable<AuditRow>(SPEC, adminApi.audit);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const fields: FilterField[] = [
    { key: "action", label: "Action", options: (actions.data ?? []).map((a) => ({ value: a, label: a })) },
    { key: "result", label: "Result", options: RESULTS.map((v) => ({ value: v, label: v })) },
    { key: "targetType", label: "Target type", text: true },
    { key: "from", label: "From", date: true },
    { key: "to", label: "to", date: true },
  ];
  const only = (key: "actor" | "targetId", value: string) => table.update({ filters: { ...table.query.filters, [key]: value } });

  return (
    <>
      <FilterBar query={table.query} fields={fields} update={table.update} reset={table.reset}>
        <ExportButton permission="audit:export" path="/admin/audit/export.csv" table={table} personal />
      </FilterBar>
      <div className="mb-3 flex flex-wrap gap-2">
        {(["actor", "targetId"] as const).filter((k) => table.query.filters[k]).map((k) => (
          <button key={k} type="button" className={buttonClass} onClick={() => {
            const { [k]: _removed, ...filters } = table.query.filters;
            table.update({ filters });
          }}>
            {k === "actor" ? "One actor" : "One target"} ✕
          </button>
        ))}
      </div>
      <DataTable
        caption="Audit log"
        columns={COLUMNS}
        rowId={(r) => r.id}
        table={table}
        spec={SPEC}
        emptyTitle="No audit events match"
        actions={(r) => <button type="button" className={buttonClass} onClick={() => setOpen(r)}>Details</button>}
      />
      <ConfirmDialog
        open={!!open}
        title={open?.action ?? ""}
        description={open && (
          <span className="block max-h-72 overflow-y-auto text-left">
            {open.summary && <span className="mb-2 block">{open.summary}</span>}
            {/* rendered as text, never as HTML */}
            {open.meta && <span className="block whitespace-pre-wrap break-all rounded bg-black/40 p-2 font-mono text-xs">{JSON.stringify(open.meta, null, 2)}</span>}
            <span className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={buttonClass} onClick={() => { only("actor", open.actorId); setOpen(null); }}>Only this actor</button>
              {open.targetId && <button type="button" className={buttonClass} onClick={() => { only("targetId", open.targetId); setOpen(null); }}>Only this target</button>}
            </span>
          </span>
        )}
        confirmLabel="Close"
        onCancel={() => setOpen(null)}
        onConfirm={() => setOpen(null)}
      />
    </>
  );
}

export default function AuditPage() {
  const { can } = useAdminMe();
  if (!can("audit:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Audit log" description="Audit records cannot be edited or deleted." />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}><Audit /></Suspense>
    </>
  );
}
