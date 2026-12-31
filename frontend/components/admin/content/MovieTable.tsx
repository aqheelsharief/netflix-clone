"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import ExportButton from "@/components/admin/ui/ExportButton";
import DataTable, { type Column } from "@/components/admin/ui/DataTable";
import FilterBar, { type FilterField } from "@/components/admin/ui/FilterBar";
import { Allowed, Badge, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { useAdminAction } from "@/hooks/useAdminAction";
import { useAdminTable } from "@/hooks/useAdminTable";
import { adminApi } from "@/lib/api/adminApi";
import { formatCount, formatDay } from "@/lib/admin/format";
import type { TableSpec } from "@/lib/admin/tableQuery";
import type { AdminMovie } from "@/types/admin";
import BulkBar from "./BulkBar";
import Poster from "./Poster";

const SPEC: TableSpec = {
  sortable: ["createdAt", "title", "year", "views", "publishedAt"],
  defaultSort: "-createdAt",
  filters: { isPublished: ["true", "false"], maturityRating: ["All", "7+", "13+", "16+", "18+"], genres: "text", language: "text", year: "text" },
};
const FIELDS: FilterField[] = [
  { key: "isPublished", label: "Status", options: [{ value: "true", label: "Published" }, { value: "false", label: "Draft" }] },
  { key: "maturityRating", label: "Maturity", options: ["All", "7+", "13+", "16+", "18+"].map((v) => ({ value: v, label: v })) },
  { key: "genres", label: "Genre", text: true },
  { key: "language", label: "Language", text: true },
  { key: "year", label: "Year", text: true },
];

/** What a draft still lacks, from the row. The server's answer (PUBLISH_BLOCKED) is the real one. */
const missing = (m: AdminMovie) => [!m.poster && "No poster", !m.description && "No description", !m.hasVideo && "No video"].filter(Boolean) as string[];

export default function MovieTable({ publishing = false }: { publishing?: boolean }) {
  const table = useAdminTable<AdminMovie>(SPEC, adminApi.movies);
  const { can } = useAdminMe();
  const action = useAdminAction();
  const [selected, setSelected] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<AdminMovie | null>(null);
  const [hiding, setHiding] = useState<AdminMovie | null>(null);
  const writer = can("content:write");

  // A selection never survives a page or filter change: you only act on rows you can see.
  const key = new URLSearchParams(table.params).toString();
  useEffect(() => setSelected([]), [key]);

  const setPublished = (movie: AdminMovie, value: boolean) =>
    action.run(async () => {
      await adminApi.publishMovie(movie.id, value);
      return value ? "Published" : "Unpublished";
    }, () => {
      setHiding(null);
      table.reload();
    });

  const columns: Column<AdminMovie>[] = [
    {
      key: "title", header: "Title", sortKey: "title",
      render: (m) => (
        <Link href={`/admin/movies/${m.id}`} className="flex items-center gap-3 hover:underline">
          <Poster src={m.poster} />
          <span className="min-w-0 font-medium">{m.title} <span className="font-normal text-white/50">({m.year})</span></span>
        </Link>
      ),
    },
    { key: "status", header: "Status", render: (m) => <Badge tone={m.isPublished ? "green" : "grey"}>{m.isPublished ? "Published" : "Draft"}</Badge> },
    ...(publishing
      ? [{ key: "ready", header: "Readiness", render: (m: AdminMovie) => missing(m).length
          ? <span className="flex flex-wrap justify-end gap-1 sm:justify-start">{missing(m).map((x) => <Badge key={x} tone="amber">{x}</Badge>)}</span>
          : <Badge tone="green">Ready</Badge> }]
      : [
          { key: "genres", header: "Genres", hideOnMobile: true, render: (m: AdminMovie) => `${m.genres.slice(0, 2).join(", ")}${m.genres.length > 2 ? ` +${m.genres.length - 2}` : ""}` || "—" },
          { key: "maturity", header: "Maturity", hideOnMobile: true, render: (m: AdminMovie) => m.maturityRating },
          { key: "views", header: "Views", sortKey: "views", render: (m: AdminMovie) => formatCount(m.views ?? 0) },
          { key: "created", header: "Created", sortKey: "createdAt", hideOnMobile: true, render: (m: AdminMovie) => formatDay(m.createdAt) },
        ]),
  ];

  return (
    <>
      <FilterBar query={table.query} fields={publishing ? FIELDS.slice(0, 1) : FIELDS} searchLabel="Search title" update={table.update} reset={table.reset}>
        {!publishing && <ExportButton permission="exports:run" path="/admin/movies/export.csv" table={table} />}
      </FilterBar>
      {writer && <BulkBar type="movie" ids={selected} names={Object.fromEntries((table.items ?? []).map((m) => [m.id, m.title]))} onDone={table.reload} onClear={() => setSelected([])} />}
      <DataTable
        caption="Movies"
        columns={columns}
        rowId={(m) => m.id}
        table={table}
        spec={SPEC}
        emptyTitle="No movies yet"
        selection={writer ? { ids: selected, onChange: setSelected } : undefined}
        actions={writer ? (m) => (
          <div className="flex flex-wrap justify-end gap-2">
            <Link href={`/admin/movies/${m.id}`} className={buttonClass}>Edit</Link>
            <button type="button" className={buttonClass} disabled={action.pending} onClick={() => (m.isPublished ? setHiding(m) : setPublished(m, true))}>
              {m.isPublished ? "Unpublish" : "Publish"}
            </button>
            <Allowed permission="content:delete">
              <button type="button" className={dangerButtonClass} onClick={() => setDeleting(m)}>Delete</button>
            </Allowed>
          </div>
        ) : undefined}
      />
      <ConfirmDialog open={!!hiding} title="Unpublish this movie?" description={`Viewers stop seeing "${hiding?.title}" immediately.`} confirmLabel="Unpublish" loading={action.pending} onCancel={() => setHiding(null)} onConfirm={() => hiding && setPublished(hiding, false)} />
      <ConfirmDialog
        open={!!deleting}
        destructive
        title="Delete movie?"
        description={`"${deleting?.title}" is deleted with its video file, watchlist entries, watch progress and view history. This cannot be undone.`}
        confirmLabel="Delete"
        loading={action.pending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && action.run(async () => {
          await adminApi.deleteMovie(deleting.id);
          return "Movie deleted";
        }, () => {
          setDeleting(null);
          setSelected([]);
          table.reload();
        })}
      />
    </>
  );
}
