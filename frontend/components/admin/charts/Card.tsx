"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/admin/ui";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError, type AdminError } from "@/lib/admin/errors";
import type { Metric } from "@/types/admin";

export type Table = { head: string[]; rows: (string | number)[][] };

/*
| One dashboard card: it loads its own metric (one slow or failing chart never blanks the page), only once it is
| near the screen, and always offers the same numbers as a table for people who cannot read the chart.
*/
export default function Card<T>({ title, metric, range, tick, empty, chart, table, note, wide }: {
  title: string; metric: string; range: Record<string, string>; tick: number;
  empty: (data: T) => boolean; chart: (data: T) => ReactNode; table: (data: T) => Table; note?: (data: T) => ReactNode; wide?: boolean;
}) {
  const box = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [asTable, setAsTable] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "200px" });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const { data, error, loading, reload } = useAsyncData<Metric<T>>((signal) => adminApi.analytics<T>(metric, range, signal), [metric, JSON.stringify(range)], { enabled: near });
  // Refresh: reload() keeps the old picture on screen while the new numbers arrive.
  const seen = useRef(tick);
  useEffect(() => {
    if (seen.current !== tick) {
      seen.current = tick;
      reload();
    }
  }, [tick, reload]);

  const shown = data && !empty(data.data) ? data.data : null;
  const rows = shown && asTable ? table(shown) : null;
  return (
    <section ref={box} aria-label={title} className={`min-w-0 rounded-lg border border-white/10 p-4 ${wide ? "lg:col-span-2" : ""}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {shown && <button type="button" className={buttonClass} aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>{asTable ? "Chart" : "Table"}</button>}
      </div>
      {error ? (
        <ErrorState message={describeError(error as AdminError)} onRetry={reload} />
      ) : !data ? (
        <Skeleton className="h-64 w-full" />
      ) : !shown ? (
        <EmptyState title="No data in this range" hint="Try a wider range." />
      ) : (
        <div className={loading ? "opacity-60" : ""}>
          {rows ? (
            <div className="max-h-64 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead><tr>{rows.head.map((h) => <th key={h} scope="col" className="px-2 py-1 font-medium text-white/60">{h}</th>)}</tr></thead>
                <tbody>{rows.rows.map((row, i) => <tr key={i} className="border-t border-white/10">{row.map((cell, j) => <td key={j} className="break-words px-2 py-1">{cell}</td>)}</tr>)}</tbody>
              </table>
            </div>
          ) : chart(shown)}
          {note && <div className="mt-2 text-sm text-white/60">{note(shown)}</div>}
        </div>
      )}
    </section>
  );
}
