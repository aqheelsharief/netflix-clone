"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import AdminShell from "@/components/admin/AdminShell";
import SeriesForm from "@/components/admin/series/SeriesForm";
import { StatusPill } from "@/components/admin/series/StatusPill";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { ghostButton, inputClass, primaryButton } from "@/components/admin/fields";
import { useAsyncData } from "@/hooks/useAsyncData";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";

const PAGE_SIZE = 20;

export default function AdminSeriesListPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"" | "published" | "draft">("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const { data, error, loading, reload } = useAsyncData(
    (signal) => seriesAdminApi.list({ page, limit: PAGE_SIZE, q: q.trim() || undefined, status: status || undefined }, signal),
    [page, q, status],
  );

  return (
    <AdminShell title="Netflix Admin" subtitle="Manage series" backHref="/upload" backLabel="Movies">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
          <input aria-label="Search series" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search by title" className={`${inputClass} pl-10`} />
        </div>
        <select aria-label="Filter by status" value={status} onChange={(e) => { setStatus(e.target.value as typeof status); setPage(1); }} className={`${inputClass} w-auto`}>
          <option value="">All</option>
          <option value="published">Published</option>
          <option value="draft">Drafts</option>
        </select>
        <button type="button" onClick={() => setCreating((v) => !v)} className={primaryButton}><Plus className="h-4 w-4" />{creating ? "Close" : "New series"}</button>
      </div>

      {creating && (
        <section className="mb-8 rounded-2xl border border-white/10 bg-[#1f1f1f] p-5">
          <h2 className="mb-4 text-lg font-semibold">New series</h2>
          <SeriesForm onSaved={(series) => router.push(`/upload/series/${series.id}`)} />
        </section>
      )}

      {loading && !data ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>
      ) : error ? (
        <ErrorState message={error.message} onRetry={reload} />
      ) : data && data.items.length === 0 ? (
        <EmptyState title={q || status ? "No series match" : "No series yet"} hint={q || status ? "Try a different search." : "Create the first one with New series."} />
      ) : (
        data && (
          <>
            <ul className="space-y-3">
              {data.items.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => router.push(`/upload/series/${s.id}`)} className="flex w-full items-center gap-4 rounded-xl border border-white/10 bg-[#1f1f1f] p-3 text-left hover:border-white/30">
                    <img src={s.poster} alt="" className="h-20 w-14 rounded object-cover" loading="lazy" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{s.title} <span className="font-normal text-white/50">({s.releaseYear})</span></p>
                      <p className="text-xs text-white/50">{s.seasonCount} season{s.seasonCount === 1 ? "" : "s"} · {s.publishedEpisodeCount}/{s.episodeCount} episodes published · {s.views} views</p>
                    </div>
                    <StatusPill published={s.isPublished} />
                  </button>
                </li>
              ))}
            </ul>
            {data.pagination.totalPages > 1 && (
              <div className="mt-6 flex items-center justify-center gap-3 text-sm">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className={ghostButton}>Previous</button>
                <span className="text-white/60">Page {data.pagination.page} of {data.pagination.totalPages}</span>
                <button type="button" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)} className={ghostButton}>Next</button>
              </div>
            )}
          </>
        )
      )}
    </AdminShell>
  );
}
