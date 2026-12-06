"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, X } from "lucide-react";
import { TextAreaField, TextField, Field, inputClass, primaryButton, ghostButton } from "@/components/admin/fields";
import { useToast } from "@/components/ui/Toast";
import { getApiError } from "@/lib/api/apiError";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";
import {
  buildEpisodeForm, emptyEpisodeValues, episodeToValues, readVideoDuration, validateEpisode, validateVideoFile,
  type EpisodeFormValues, type FieldErrors,
} from "@/lib/adminSeries";
import { formatClock } from "@/lib/time";
import type { AdminEpisode } from "@/lib/seriesTypes";

type Props = { seasonId: string; seasonNumber: number; episode?: AdminEpisode; nextNumber: number; onSaved: (episode: AdminEpisode) => void; onCancel: () => void };

/*
| Create an episode (video required) or edit one (video optional: choosing a file REPLACES it).
| While the upload runs: the form is locked, a progress bar and a Cancel button show, and leaving the tab asks first.
| Cancel aborts the request; the server removes any half-written file itself.
*/
export default function EpisodeForm({ seasonId, seasonNumber, episode, nextNumber, onSaved, onCancel }: Props) {
  const toast = useToast();
  const creating = !episode;
  const [values, setValues] = useState<EpisodeFormValues>(() => (episode ? episodeToValues(episode) : emptyEpisodeValues(nextNumber)));
  const [file, setFile] = useState<File | null>(null);
  const [detected, setDetected] = useState<number | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [progress, setProgress] = useState<number | null>(null); // null = not uploading
  const controller = useRef<AbortController | null>(null);
  const busy = progress !== null;

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  useEffect(() => () => controller.current?.abort(), []); // leaving the page cancels an upload in flight

  const set = (key: keyof EpisodeFormValues) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const pickFile = async (chosen: File | null) => {
    setFile(chosen);
    setDetected(null);
    setErrors((prev) => ({ ...prev, video: validateVideoFile(chosen, { required: creating }) ?? "" }));
    if (!chosen) return;
    const seconds = await readVideoDuration(chosen);
    setDetected(seconds);
    if (seconds && !values.durationSec.trim()) setValues((v) => ({ ...v, durationSec: String(seconds) })); // never overwrite what the admin typed
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = validateEpisode(values, file, { creating });
    setErrors(found);
    if (Object.keys(found).length) return;
    const form = buildEpisodeForm(values, file, { creating });
    controller.current = new AbortController();
    setProgress(0);
    try {
      const options = { signal: controller.current.signal, onProgress: (e: { loaded: number; total?: number }) => e.total && setProgress(Math.round((e.loaded / e.total) * 100)) };
      const saved = episode ? await seriesAdminApi.updateEpisode(episode.id, form, options) : await seriesAdminApi.createEpisode(seasonId, form, options);
      toast.success(creating ? "Episode created as a draft" : "Episode saved");
      onSaved(saved);
    } catch (error) {
      const info = getApiError(error);
      if (info.code === "ERR_CANCELED" || (error as { code?: string })?.code === "ERR_CANCELED") return;
      if (info.fields) setErrors(info.fields);
      else toast.error(info.message);
    } finally {
      setProgress(null);
    }
  };

  const mismatch = detected && values.durationSec.trim() && Math.abs(Number(values.durationSec) - detected) > 2;

  return (
    <form onSubmit={submit} noValidate className="grid gap-4 rounded-xl border border-white/10 bg-[#181818] p-4 md:grid-cols-2">
      <fieldset disabled={busy} className="contents">
        <p className="text-sm font-semibold md:col-span-2">{creating ? `New episode in season ${seasonNumber}` : `Edit episode ${episode.episodeNumber}`}</p>
        <TextField id="ep-number" label="Episode number" value={values.episodeNumber} onChange={set("episodeNumber")} error={errors.episodeNumber} inputMode="numeric" />
        <TextField id="ep-title" label="Title" value={values.title} onChange={set("title")} error={errors.title} maxLength={150} />
        <TextAreaField id="ep-description" label="Description (optional)" value={values.description} onChange={set("description")} error={errors.description} maxLength={1500} className="md:col-span-2" />
        <TextField id="ep-thumbnail" label="Thumbnail link" value={values.thumbnail} onChange={set("thumbnail")} error={errors.thumbnail} placeholder="https://…" inputMode="url" className="md:col-span-2" />

        <Field htmlFor="ep-video" label={creating ? "Video file" : "Replace video (optional)"} error={errors.video} hint={`mp4, webm, mov, mkv or mpeg, up to 100 MB`} className="md:col-span-2">
          <input id="ep-video" type="file" accept="video/*" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} className={inputClass} />
        </Field>

        <TextField
          id="ep-duration" label="Duration (seconds)" value={values.durationSec} onChange={set("durationSec")} error={errors.durationSec} inputMode="numeric"
          hint={detected ? `This video is ${formatClock(detected)} (${detected}s)${mismatch ? ". Your value is different." : ""}` : values.durationSec ? formatClock(Number(values.durationSec)) : "Filled in from the file when the browser can read it"}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField id="ep-intro-start" label="Intro starts (s)" value={values.introStartSec} onChange={set("introStartSec")} error={errors.introStartSec} inputMode="numeric" />
          <TextField id="ep-intro-end" label="Intro ends (s)" value={values.introEndSec} onChange={set("introEndSec")} error={errors.introEndSec} inputMode="numeric" />
        </div>
      </fieldset>

      {busy && (
        <div className="md:col-span-2" role="progressbar" aria-valuenow={progress ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label="Upload progress">
          <div className="h-2 overflow-hidden rounded bg-white/10"><div className="h-full bg-red-600 transition-all" style={{ width: `${progress}%` }} /></div>
          <p className="mt-1 text-xs text-white/60">{progress === 100 ? "Processing…" : `Uploading ${progress}%`}</p>
        </div>
      )}

      <div className="flex gap-2 md:col-span-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {creating ? "Create episode" : "Save episode"}
        </button>
        {busy ? (
          <button type="button" onClick={() => controller.current?.abort()} className={ghostButton}><X className="h-4 w-4" />Cancel upload</button>
        ) : (
          <button type="button" onClick={onCancel} className={ghostButton}>Close</button>
        )}
      </div>
    </form>
  );
}
