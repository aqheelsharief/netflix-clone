"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CascadeDeleteDialog from "@/components/admin/series/CascadeDeleteDialog";
import ExportButton from "@/components/admin/ui/ExportButton";
import DataTable, { type Column } from "@/components/admin/ui/DataTable";
import FilterBar, { type FilterField } from "@/components/admin/ui/FilterBar";
import { Allowed, Badge, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { useAdminTable } from "@/hooks/useAdminTable";
import { adminApi } from "@/lib/api/adminApi";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";
import { formatCount, formatDay } from "@/lib/admin/format";
import type { TableSpec } from "@/lib/admin/tableQuery";
import type { AdminSeriesRow } from "@/types/admin";
import BulkBar from "./BulkBar";
import Poster from "./Poster";

const SPEC: TableSpec = { sortable: ["createdAt", "title", "views"], defaultSort: "-createdAt", filters: { isPublished: ["true", "false"] } };
const FIELDS: FilterField[] = [{ key: "isPublished", label: "Status", options: [{ value: "true", label: "Published" }, { value: "false", label: "Draft" }] }];

export default function SeriesTable({ publishing = false }: { publishing?: boolean }) {
  const table = useAdminTable<AdminSeriesRow>(SPEC, adminApi.series);
  const { can } = useAdminMe();
  const [selected, setSelected] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<AdminSeriesRow | null>(null);
  const writer = can("content:write");

  const key = new URLSearchParams(table.params).toString();
  useEffect(() => setSelected([]), [key]);

  const columns: Column<AdminSeriesRow>[] = [
    {
      key: "title", header: "Title", sortKey: "title",
      render: (s) => {
        const body = <><Poster src={s.poster} /><span className="min-w-0 font-medium">{s.title} <span className="font-normal text-white/50">({s.releaseYear})</span></span></>;
        // The series page uses write routes, so a read-only role gets the list and nothing to open.
        return writer ? <Link href={`/admin/series/${s.id}`} className="flex items-center gap-3 hover:underline">{body}</Link> : <span className="flex items-center gap-3">{body}</span>;
      },
    },
    { key: "status", header: "Status", render: (s) => <Badge tone={s.isPublished ? "green" : "grey"}>{s.isPublished ? "Published" : "Draft"}</Badge> },
    { key: "seasons", header: "Seasons", render: (s) => s.seasonCount },
    { key: "episodes", header: "Episodes", render: (s) => `${s.publishedEpisodeCount}/${s.episodeCount} published` },
    ...(publishing ? [] : [
      { key: "views", header: "Views", sortKey: "views", render: (s: AdminSeriesRow) => formatCount(s.views ?? 0) },
      { key: "created", header: "Created", sortKey: "createdAt", hideOnMobile: true, render: (s: AdminSeriesRow) => formatDay(s.createdAt) },
    ]),
  ];

  return (
    <>
      <FilterBar query={table.query} fields={FIELDS} searchLabel="Search title" update={table.update} reset={table.reset}>
        {!publishing && <ExportButton permission="exports:run" path="/admin/series/export.csv" table={table} />}
      </FilterBar>
      {writer && <BulkBar type="series" ids={selected} names={Object.fromEntries((table.items ?? []).map((s) => [s.id, s.title]))} onDone={table.reload} onClear={() => setSelected([])} />}
      <DataTable
        caption="Series"
        columns={columns}
        rowId={(s) => s.id}
        table={table}
        spec={SPEC}
        emptyTitle="No series yet"
        selection={writer ? { ids: selected, onChange: setSelected } : undefined}
        actions={writer ? (s) => (
          <div className="flex justify-end gap-2">
            <Link href={`/admin/series/${s.id}`} className={buttonClass}>Manage</Link>
            <Allowed permission="content:delete">
              <button type="button" className={dangerButtonClass} onClick={() => setDeleting(s)}>Delete</button>
            </Allowed>
          </div>
        ) : undefined}
      />
      <CascadeDeleteDialog
        open={!!deleting}
        noun="series"
        name={deleting?.title ?? ""}
        run={(cascade) => seriesAdminApi.removeSeries(deleting!.id, cascade)}
        onDeleted={() => { setDeleting(null); setSelected([]); table.reload(); }}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}
