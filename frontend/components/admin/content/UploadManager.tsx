"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { TextAreaField, TextField, inputClass } from "@/components/admin/fields";
import { Badge, buttonClass, dangerButtonClass, selectClass } from "@/components/admin/ui";
import { useAsyncData } from "@/hooks/useAsyncData";
import { useUnsavedWarning } from "@/hooks/useUnsavedWarning";
import { adminApi } from "@/lib/api/adminApi";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";
import { buildEpisodeForm, emptyEpisodeValues, readVideoDuration, validateEpisode, validateVideoFile, type EpisodeFormValues } from "@/lib/adminSeries";
import { buildMovieForm, emptyMovieValues, validateMovie, type MovieValues } from "@/lib/admin/movieForm";
import { describeError, isCancel, toAdminError } from "@/lib/admin/errors";
import Progress from "./Progress";

type Status = "editing" | "waiting" | "uploading" | "done" | "failed" | "cancelled";
type Common = { key: number; file: File; status: Status; percent: number; errors: Record<string, string>; message: string; publish: boolean; resultId?: string };
type Item = Common & ({ kind: "movie"; values: MovieValues } | { kind: "episode"; values: EpisodeFormValues; seasonId: string; seriesId: string; label: string });

const LABEL: Record<Status, string> = { editing: "Not started", waiting: "Waiting", uploading: "Uploading", done: "Done", failed: "Failed", cancelled: "Cancelled" };
const TONE = { editing: "grey", waiting: "amber", uploading: "amber", done: "green", failed: "red", cancelled: "grey" } as const;

const MOVIE_INPUTS: [keyof MovieValues, string][] = [["title", "Title"], ["year", "Year"], ["rating", "Age rating"], ["duration", "Duration"], ["poster", "Poster link"], ["backdrop", "Backdrop link"]];
const EPISODE_INPUTS: [keyof EpisodeFormValues, string][] = [["episodeNumber", "Number"], ["title", "Title"], ["durationSec", "Duration (seconds)"], ["thumbnail", "Thumbnail link"]];

const check = (item: Item) => {
  const errors: Record<string, string> = item.kind === "movie" ? validateMovie(item.values) : validateEpisode(item.values, item.file, { creating: true });
  const fileError = validateVideoFile(item.file, { required: true });
  if (fileError) errors.video = fileError;
  return errors;
};

export default function UploadManager() {
  const [items, setItems] = useState<Item[]>([]);
  const [kind, setKind] = useState<"movie" | "episode">("movie");
  const [seriesId, setSeriesId] = useState("");
  const [seasonId, setSeasonId] = useState("");
  const next = useRef(1);
  const controller = useRef<AbortController | null>(null);
  const seriesList = useAsyncData((signal) => seriesAdminApi.list({ limit: 100 }, signal), [], { enabled: kind === "episode" });
  const series = useAsyncData((signal) => seriesAdminApi.get(seriesId, signal), [seriesId], { enabled: !!seriesId });
  const season = series.data?.id === seriesId ? series.data.seasons.find((s) => s.id === seasonId) : undefined;

  const active = items.some((i) => i.status === "waiting" || i.status === "uploading");
  useUnsavedWarning(items.some((i) => i.status !== "done"));
  useEffect(() => () => controller.current?.abort(), []);

  const patch = (key: number, change: object) => setItems((all) => all.map((i) => (i.key === key ? ({ ...i, ...change } as Item) : i)));

  const add = async (files: FileList | File[], asKind = kind) => {
    for (const file of Array.from(files)) {
      const fileError = validateVideoFile(file, { required: true });
      const common: Common = { key: next.current++, file, status: fileError ? "failed" : "editing", percent: 0, errors: {}, message: fileError ?? "", publish: false };
      const title = file.name.replace(/\.[^.]+$/, "").replace(/[._-]+/g, " ").trim().slice(0, 120);
      if (asKind === "movie") setItems((all) => [...all, { ...common, kind: "movie", values: { ...emptyMovieValues(), title } }]);
      else if (season && series.data) {
        const seconds = fileError ? null : await readVideoDuration(file);
        setItems((all) => {
          // next free number after what is on the server and already queued for this season
          const queued = all.filter((i) => i.kind === "episode" && i.seasonId === season.id).length;
          const values = { ...emptyEpisodeValues(season.episodeCount + queued + 1), title, durationSec: seconds ? String(seconds) : "" };
          return [...all, { ...common, kind: "episode", values, seasonId: season.id, seriesId, label: `${series.data!.title} · Season ${season.seasonNumber}` }];
        });
      }
    }
  };

  const start = (targets: Item[]) => {
    for (const item of targets) {
      const errors = check(item);
      patch(item.key, Object.keys(errors).length ? { errors, message: errors.video ?? "Fill in the highlighted fields" } : { errors, status: "waiting", message: "", percent: 0 });
    }
  };

  // The worker: whenever nothing is uploading, take the first waiting item.
  const running = useRef(false);
  useEffect(() => {
    const item = items.find((i) => i.status === "waiting");
    if (!item || running.current) return;
    running.current = true;
    controller.current = new AbortController();
    patch(item.key, { status: "uploading", percent: 0 });
    const onProgress = (percent: number) => patch(item.key, { percent });

    (async () => {
      let id = "";
      try {
        if (item.kind === "movie") {
          id = await adminApi.saveMovie(null, buildMovieForm(item.values, item.file, { draft: true }), controller.current!.signal, onProgress);
          if (item.publish) await adminApi.publishMovie(id, true);
        } else {
          const saved = await seriesAdminApi.createEpisode(item.seasonId, buildEpisodeForm(item.values, item.file, { creating: true }), {
            signal: controller.current!.signal,
            onProgress: (e) => e.total && onProgress(Math.round((e.loaded / e.total) * 100)),
          });
          id = saved.id;
          if (item.publish) await seriesAdminApi.publishEpisode(id, true);
        }
        running.current = false;
        patch(item.key, { status: "done", resultId: id, message: item.publish ? "Published" : "Saved as a draft" });
      } catch (cause) {
        running.current = false;
        const failed = toAdminError(cause);
        if (id) patch(item.key, { status: "done", resultId: id, message: `Saved as a draft. ${failed.message}` });
        else if (isCancel(cause)) patch(item.key, { status: "cancelled" });
        else patch(item.key, { status: "failed", errors: failed.fields ?? {}, message: describeError(failed) });
        // Rate limited: stop the queue instead of burning through it.
        if (failed.status === 429) setItems((all) => all.map((i) => (i.status === "waiting" ? { ...i, status: "editing" } : i)));
      }
    })();
  }, [items]);

  const editable = (i: Item) => i.status === "editing" || i.status === "failed" || i.status === "cancelled";
  const canAdd = kind === "movie" || !!season;

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); if (canAdd) add(e.dataTransfer.files); }}
      className="min-h-64"
    >
      <div className="mb-5 flex flex-wrap items-end gap-2 rounded-lg border border-dashed border-white/20 p-4">
        <select aria-label="What to upload" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as "movie" | "episode")}>
          <option value="movie">Movies</option>
          <option value="episode">Episodes</option>
        </select>
        {kind === "episode" && (
          <>
            <select aria-label="Series" className={selectClass} value={seriesId} onChange={(e) => { setSeriesId(e.target.value); setSeasonId(""); }}>
              <option value="">Choose series…</option>
              {seriesList.data?.items.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
            <select aria-label="Season" className={selectClass} value={seasonId} onChange={(e) => setSeasonId(e.target.value)} disabled={!seriesId}>
              <option value="">Choose season…</option>
              {series.data?.id === seriesId && series.data.seasons.map((s) => <option key={s.id} value={s.id}>Season {s.seasonNumber}</option>)}
            </select>
          </>
        )}
        <label className={`${dangerButtonClass} cursor-pointer ${canAdd ? "" : "pointer-events-none opacity-40"}`}>
          Add video files
          <input type="file" accept="video/*" multiple disabled={!canAdd} className="sr-only" onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
        </label>
        <span className="text-sm text-white/50">or drop them here</span>
        {kind === "episode" && seriesList.data?.items.length === 0 && <Link href="/admin/series/new" className="text-sm underline">No series yet: create one first</Link>}
        {items.some((i) => i.status === "editing") && <button type="button" className={`${buttonClass} ml-auto`} onClick={() => start(items.filter((i) => i.status === "editing"))}>Start all</button>}
      </div>

      <p className="sr-only" aria-live="polite">{active ? "Upload in progress" : ""}</p>
      <ul className="space-y-4">
        {items.map((item) => (
          <li key={item.key} className="rounded-lg border border-white/10 p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 break-all text-sm font-medium">{item.file.name} <span className="font-normal text-white/50">{(item.file.size / 1048576).toFixed(1)} MB{item.kind === "episode" ? ` · ${item.label}` : ""}</span></span>
              <Badge tone={TONE[item.status]}>{LABEL[item.status]}</Badge>
            </div>
            {editable(item) && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(item.kind === "movie" ? MOVIE_INPUTS : EPISODE_INPUTS).map(([field, label]) => (
                  <TextField key={field} id={`u${item.key}-${field}`} label={label} error={item.errors[field]} value={(item.values as Record<string, string | boolean>)[field] as string}
                    onChange={(e) => patch(item.key, { values: { ...item.values, [field]: e.target.value }, errors: { ...item.errors, [field]: "" }, message: "" })} />
                ))}
                {item.kind === "movie" && (
                  <TextAreaField id={`u${item.key}-description`} label="Description" className="sm:col-span-2 lg:col-span-4" error={item.errors.description} value={item.values.description}
                    onChange={(e) => patch(item.key, { values: { ...item.values, description: e.target.value }, errors: { ...item.errors, description: "" }, message: "" })} />
                )}
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5" checked={item.publish} onChange={(e) => patch(item.key, { publish: e.target.checked })} /> Publish after upload
                </label>
              </div>
            )}
            {item.status === "uploading" && <Progress percent={item.percent} />}
            {item.message && <p role="status" className={`mt-2 text-sm ${item.status === "failed" ? "text-red-400" : "text-white/60"}`}>{item.message}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {editable(item) && !validateVideoFile(item.file, { required: true }) && (
                <button type="button" className={dangerButtonClass} onClick={() => start([item])}>{item.status === "editing" ? "Start" : "Retry"}</button>
              )}
              {item.status === "uploading" && <button type="button" className={buttonClass} onClick={() => controller.current?.abort()}>Cancel</button>}
              {item.status === "waiting" && <button type="button" className={buttonClass} onClick={() => patch(item.key, { status: "cancelled" })}>Cancel</button>}
              {item.status === "done" && item.resultId && <Link className={buttonClass} href={item.kind === "movie" ? `/admin/movies/${item.resultId}` : `/admin/series/${item.seriesId}`}>Open</Link>}
              {item.status !== "uploading" && <button type="button" className={buttonClass} onClick={() => setItems((all) => all.filter((i) => i.key !== item.key))}>Remove</button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
