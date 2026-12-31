"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import SeriesForm from "@/components/admin/series/SeriesForm";
import SeasonPanel from "@/components/admin/series/SeasonPanel";
import CascadeDeleteDialog from "@/components/admin/series/CascadeDeleteDialog";
import { PublishButton, StatusPill } from "@/components/admin/series/StatusPill";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { TextField, ghostButton, primaryButton } from "@/components/admin/fields";
import { useToast } from "@/components/ui/Toast";
import { useAsyncData } from "@/hooks/useAsyncData";
import { getApiError } from "@/lib/api/apiError";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";
import { validateSeasonNumber } from "@/lib/adminSeries";

function SeriesManager() {
  const { id: seriesId } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const { data: series, error, loading, reload } = useAsyncData((signal) => seriesAdminApi.get(seriesId, signal), [seriesId]);
  const [deleting, setDeleting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [seasonNumber, setSeasonNumber] = useState("");
  const [seasonError, setSeasonError] = useState("");
  const [addingSeason, setAddingSeason] = useState(false);

  const togglePublish = async () => {
    if (!series) return;
    setPublishing(true);
    try {
      await seriesAdminApi.publishSeries(series.id, !series.isPublished);
      reload();
    } catch (e) {
      toast.error(getApiError(e).message); // "Series cannot be published: it needs at least one published season."
    } finally {
      setPublishing(false);
    }
  };

  const addSeason = async () => {
    if (!series) return;
    const number = seasonNumber.trim() || String((series.seasons.at(-1)?.seasonNumber ?? 0) + 1);
    const problem = validateSeasonNumber(number);
    if (problem) return setSeasonError(problem);
    setSeasonError("");
    setAddingSeason(true);
    try {
      await seriesAdminApi.createSeason(series.id, { seasonNumber: Number(number) });
      toast.success(`Season ${number} created as a draft`);
      setSeasonNumber("");
      reload();
    } catch (e) {
      const info = getApiError(e);
      if (info.fields?.seasonNumber || info.code === "CONFLICT") setSeasonError(info.message);
      else toast.error(info.message);
    } finally {
      setAddingSeason(false);
    }
  };

  return (
    <>
      <Link href="/admin/series" className="mb-3 inline-flex min-h-11 items-center text-sm text-white/60 hover:text-white">← All series</Link>
      <PageHeader title={series?.title ?? "Series"} description="Seasons and episodes" />
      {loading && !series ? (
        <div className="space-y-3"><Skeleton className="h-40 w-full" /><Skeleton className="h-24 w-full" /></div>
      ) : error ? (
        <ErrorState variant={error.status === 404 ? "notFound" : "generic"} message={error.message} onRetry={reload} onBack={() => router.push("/admin/series")} backLabel="All series" />
      ) : series ? (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center gap-3">
            <StatusPill published={series.isPublished} />
            <PublishButton published={series.isPublished} busy={publishing} onToggle={togglePublish} label="series" />
            <span className="text-sm text-white/50">{series.seasonCount} seasons · {series.publishedEpisodeCount}/{series.episodeCount} episodes published</span>
            <button type="button" onClick={() => setDeleting(true)} className={`${ghostButton} ml-auto`}><Trash2 className="h-4 w-4" />Delete series</button>
          </div>

          <section className="rounded-2xl border border-white/10 bg-[#1f1f1f] p-5">
            <h2 className="mb-4 text-lg font-semibold">Details</h2>
            <SeriesForm key={series.updatedAt ?? series.id} initial={series} onSaved={reload} />
          </section>

          <section>
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <h2 className="mr-auto text-lg font-semibold">Seasons</h2>
              <TextField id="new-season" label="Season number" value={seasonNumber} onChange={(e) => { setSeasonNumber(e.target.value); setSeasonError(""); }} placeholder={String((series.seasons.at(-1)?.seasonNumber ?? 0) + 1)} error={seasonError} inputMode="numeric" className="w-40" />
              <button type="button" onClick={addSeason} disabled={addingSeason} className={primaryButton}><Plus className="h-4 w-4" />Add season</button>
            </div>
            {series.seasons.length === 0 ? (
              <EmptyState title="No seasons yet" hint="Add season 1, then add its episodes." />
            ) : (
              <div className="space-y-4">{series.seasons.map((s) => <SeasonPanel key={s.id} season={s} onChanged={reload} />)}</div>
            )}
          </section>

          <CascadeDeleteDialog open={deleting} noun="series" name={series.title} run={(cascade) => seriesAdminApi.removeSeries(series.id, cascade)} onDeleted={() => router.push("/admin/series")} onClose={() => setDeleting(false)} />
        </div>
      ) : null}
    </>
  );
}

// These screens use the write routes, so they need content:write.
export default function SeriesManagerPage() {
  return useAdminMe().can("content:write") ? <SeriesManager /> : <NoAccess />;
}
