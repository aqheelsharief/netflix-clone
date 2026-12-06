"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Pencil, Trash2 } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { getApiError } from "@/lib/api/apiError";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";
import type { AdminSeason } from "@/lib/seriesTypes";
import { TextField, ghostButton, primaryButton } from "@/components/admin/fields";
import CascadeDeleteDialog from "./CascadeDeleteDialog";
import EpisodeList from "./EpisodeList";
import { PublishButton, StatusPill } from "./StatusPill";

type Props = { season: AdminSeason; onChanged: () => void };

/* One season: header with counts and publish / edit / delete, and its episodes when opened. seasonNumber is read-only on purpose (S41). */
export default function SeasonPanel({ season, onChanged }: Props) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(season.title);
  const [description, setDescription] = useState(season.description);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const togglePublish = async () => {
    setBusy(true);
    try {
      const result = await seriesAdminApi.publishSeason(season.id, !season.isPublished);
      result.warnings?.forEach((w) => toast.info(`Heads up: ${w}`)); // e.g. the series now has no published season
      onChanged();
    } catch (e) {
      toast.error(getApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await seriesAdminApi.updateSeason(season.id, { title: title.trim() || undefined, description: description.trim() || undefined });
      toast.success("Season saved");
      setEditing(false);
      onChanged();
    } catch (e) {
      toast.error(getApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-white/10 bg-[#1f1f1f]">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} season ${season.seasonNumber}`} className="flex items-center gap-2 text-left">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <span className="font-semibold">Season {season.seasonNumber}{season.title ? ` · ${season.title}` : ""}</span>
        </button>
        <span className="text-xs text-white/50">{season.publishedEpisodeCount}/{season.episodeCount} episodes published</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <StatusPill published={season.isPublished} />
          <PublishButton published={season.isPublished} busy={busy} onToggle={togglePublish} label={`season ${season.seasonNumber}`} />
          <button type="button" aria-label={`Edit season ${season.seasonNumber}`} onClick={() => setEditing((v) => !v)} className={ghostButton}><Pencil className="h-4 w-4" /></button>
          <button type="button" aria-label={`Delete season ${season.seasonNumber}`} onClick={() => setDeleting(true)} className={ghostButton}><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>

      {editing && (
        <div className="grid gap-3 border-t border-white/10 p-4 md:grid-cols-2">
          <TextField id={`s${season.id}-title`} label="Season title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} />
          <TextField id={`s${season.id}-desc`} label="Description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
          <div><button type="button" onClick={save} disabled={busy} className={primaryButton}>Save season</button></div>
        </div>
      )}

      {open && (
        <div className="border-t border-white/10 p-4">
          <EpisodeList seasonId={season.id} seasonNumber={season.seasonNumber} onChanged={onChanged} />
        </div>
      )}

      <CascadeDeleteDialog
        open={deleting}
        noun="season"
        name={`Season ${season.seasonNumber}`}
        run={(cascade) => seriesAdminApi.removeSeason(season.id, cascade)}
        onDeleted={() => { setDeleting(false); onChanged(); }}
        onClose={() => setDeleting(false)}
      />
    </section>
  );
}
