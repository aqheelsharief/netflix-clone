"use client";

import type { ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { describeError, type AdminError } from "@/lib/admin/errors";
import { PAGE_SIZES, nextSort, type TableQuery, type TableSpec } from "@/lib/admin/tableQuery";
import { formatCount } from "@/lib/admin/format";
import type { Pagination } from "@/types/admin";
import { buttonClass, selectClass } from ".";

export type Column<T> = { key: string; header: string; sortKey?: string; render: (row: T) => ReactNode; hideOnMobile?: boolean };

type Props<T> = {
  caption: string;
  columns: Column<T>[];
  rowId: (row: T) => string;
  table: {
    items: T[] | null; pagination: Pagination | null; error: AdminError | null; loading: boolean; query: TableQuery;
    reload: () => void; update: (patch: Partial<TableQuery>) => void; reset: () => void;
  };
  spec: TableSpec;
  emptyTitle: string;
  actions?: (row: T) => ReactNode;
  /** Turns on row checkboxes. The parent owns the selection. */
  selection?: { ids: string[]; onChange: (ids: string[]) => void };
};

/** One table for every list: real table from 640px, cards below. The browser never sorts or pages rows itself. */
export default function DataTable<T>({ caption, columns, rowId, table, spec, emptyTitle, actions, selection }: Props<T>) {
  const { items, pagination, error, loading, query, reload, update, reset } = table;
  const filtered = !!query.q || Object.keys(query.filters).length > 0;

  if (error) return <ErrorState message={describeError(error)} onRetry={reload} />;
  if (!items) {
    return (
      <div className="space-y-2" role="status" aria-label="Loading">
        {Array.from({ length: Math.min(query.limit, 8) }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
      </div>
    );
  }

  const pageIds = items.map(rowId);
  const allChecked = pageIds.length > 0 && pageIds.every((v) => selection?.ids.includes(v));
  const toggle = (row: string) => selection?.onChange(selection.ids.includes(row) ? selection.ids.filter((v) => v !== row) : [...selection.ids, row]);
  const check = (row: T) => (
    <label className="flex size-9 items-center justify-center">
      <input type="checkbox" className="size-5" aria-label={`Select row ${pageIds.indexOf(rowId(row)) + 1}`} checked={selection?.ids.includes(rowId(row)) ?? false} onChange={() => toggle(rowId(row))} />
    </label>
  );

  return (
    <div className={loading ? "opacity-60" : ""} aria-busy={loading}>
      <p className="sr-only" aria-live="polite">{loading ? "" : `${pagination?.total ?? 0} results`}</p>
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-3">
          <div className="w-full"><EmptyState title={filtered ? "No results for these filters" : emptyTitle} /></div>
          {filtered && <button type="button" onClick={reset} className={buttonClass}>Clear filters</button>}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-white/10 sm:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{caption}</caption>
              <thead className="bg-white/5 text-white/60">
                <tr>
                  {selection && (
                    <th scope="col" className="w-10 px-2">
                      <label className="flex size-9 items-center justify-center">
                        <input type="checkbox" className="size-5" aria-label="Select all on this page" checked={allChecked} onChange={() => selection.onChange(allChecked ? [] : pageIds)} />
                      </label>
                    </th>
                  )}
                  {columns.map((col) => {
                    const dir = col.sortKey && query.sort.replace(/^-/, "") === col.sortKey ? (query.sort.startsWith("-") ? "descending" : "ascending") : undefined;
                    return (
                      <th key={col.key} scope="col" aria-sort={dir} className="whitespace-nowrap px-3 py-1 font-medium">
                        {col.sortKey ? (
                          <button type="button" className="flex min-h-9 items-center gap-1 hover:text-white" onClick={() => update({ sort: nextSort(query.sort, col.sortKey!, spec.defaultSort) })}>
                            {col.header}
                            {dir === "ascending" && <ArrowUp className="size-3" />}
                            {dir === "descending" && <ArrowDown className="size-3" />}
                          </button>
                        ) : col.header}
                      </th>
                    );
                  })}
                  {actions && <th scope="col" className="px-3"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {items.map((row) => (
                  <tr key={rowId(row)} className="hover:bg-white/5">
                    {selection && <td className="px-2">{check(row)}</td>}
                    {columns.map((col) => <td key={col.key} className="px-3 py-3 align-middle">{col.render(row)}</td>)}
                    {actions && <td className="px-3 py-1 text-right">{actions(row)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-3 sm:hidden">
            {items.map((row) => (
              <li key={rowId(row)} className="rounded-lg border border-white/10 p-3 text-sm">
                <div className="flex items-start gap-2">
                  {selection && check(row)}
                  <div className="min-w-0 break-words">{columns[0].render(row)}</div>
                </div>
                <dl className="mt-2 space-y-1">
                  {columns.slice(1).filter((c) => !c.hideOnMobile).map((col) => (
                    <div key={col.key} className="flex justify-between gap-3">
                      <dt className="text-white/50">{col.header}</dt>
                      <dd className="min-w-0 text-right">{col.render(row)}</dd>
                    </div>
                  ))}
                </dl>
                {actions && <div className="mt-2 flex justify-end">{actions(row)}</div>}
              </li>
            ))}
          </ul>
        </>
      )}

      {pagination && pagination.total > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-white/70">
          <span>{formatCount(pagination.total)} results</span>
          <div className="flex items-center gap-2">
            <button type="button" className={buttonClass} disabled={query.page <= 1} onClick={() => update({ page: query.page - 1 })}>Previous</button>
            <span className="whitespace-nowrap">{pagination.page} / {Math.max(pagination.totalPages, 1)}</span>
            <button type="button" className={buttonClass} disabled={query.page >= pagination.totalPages} onClick={() => update({ page: query.page + 1 })}>Next</button>
          </div>
          <label className="flex items-center gap-2">
            Rows
            <select className={selectClass} value={query.limit} onChange={(e) => update({ limit: Number(e.target.value) })}>
              {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
