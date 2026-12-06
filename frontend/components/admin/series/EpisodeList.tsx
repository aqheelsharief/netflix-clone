"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useAsyncData } from "@/hooks/useAsyncData";
import { useToast } from "@/components/ui/Toast";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { getApiError } from "@/lib/api/apiError";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";
import { episodeLabel, formatDuration } from "@/lib/time";
import type { AdminEpisode } from "@/lib/seriesTypes";
import { ghostButton } from "@/components/admin/fields";
import CascadeDeleteDialog from "./CascadeDeleteDialog";
import EpisodeForm from "./EpisodeForm";
import { PublishButton, StatusPill } from "./StatusPill";

type Props = { seasonId: string; seasonNumber: number; onChanged: () => void };

/* The episodes of one season, loaded when the season is opened. Every change reloads the list and tells the parent (counts). */
export default function EpisodeList({ seasonId, seasonNumber, onChanged }: Props) {
  const toast = useToast();
  const { data, error, loading, reload } = useAsyncData((signal) => seriesAdminApi.listEpisodes(seasonId, signal), [seasonId]);
  const [editing, setEditing] = useState<AdminEpisode | "new" | null>(null);
  const [deleting, setDeleting] = useState<AdminEpisode | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const changed = () => { reload(); onChanged(); };

  const togglePublish = async (episode: AdminEpisode) => {
    setBusyId(episode.id);
    try {
      await seriesAdminApi.publishEpisode(episode.id, !episode.isPublished);
      changed();
    } catch (e) {
      toast.error(getApiError(e).message); // e.g. "Episode cannot be published: it needs a video"
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) return <Skeleton className="h-16 w-full" />;
  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  const episodes = data ?? [];
  const nextNumber = episodes.reduce((max, e) => Math.max(max, e.episodeNumber), 0) + 1;

  return (
    <div className="space-y-3">
      {episodes.length === 0 && editing !== "new" && <EmptyState title="No episodes yet" hint="Add the first episode with its video file." />}

      {episodes.map((e) =>
        editing && editing !== "new" && editing.id === e.id ? (
          <EpisodeForm key={e.id} seasonId={seasonId} seasonNumber={seasonNumber} episode={e} nextNumber={nextNumber} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); changed(); }} />
        ) : (
          <div key={e.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-[#181818] p-3">
            <img src={e.thumbnail} alt="" className="h-12 w-20 rounded object-cover" loading="lazy" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{episodeLabel(e.seasonNumber, e.episodeNumber)} · {e.title}</p>
              <p className="text-xs text-white/50">{formatDuration(e.durationSec)}{e.hasVideo ? "" : " · no video"} · {e.views} views</p>
            </div>
            <StatusPill published={e.isPublished} />
            <PublishButton published={e.isPublished} busy={busyId === e.id} onToggle={() => togglePublish(e)} label={`episode ${e.episodeNumber}`} />
            <button type="button" aria-label={`Edit episode ${e.episodeNumber}`} onClick={() => setEditing(e)} className={ghostButton}><Pencil className="h-4 w-4" /></button>
            <button type="button" aria-label={`Delete episode ${e.episodeNumber}`} onClick={() => setDeleting(e)} className={ghostButton}><Trash2 className="h-4 w-4" /></button>
          </div>
        ),
      )}

      {editing === "new" ? (
        <EpisodeForm seasonId={seasonId} seasonNumber={seasonNumber} nextNumber={nextNumber} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); changed(); }} />
      ) : (
        <button type="button" onClick={() => setEditing("new")} className={ghostButton}><Plus className="h-4 w-4" />Add episode</button>
      )}

      <CascadeDeleteDialog
        open={!!deleting}
        noun="episode"
        name={deleting ? `${episodeLabel(deleting.seasonNumber, deleting.episodeNumber)} ${deleting.title}` : ""}
        run={() => seriesAdminApi.removeEpisode(deleting!.id)}
        onDeleted={() => { setDeleting(null); changed(); }}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}
