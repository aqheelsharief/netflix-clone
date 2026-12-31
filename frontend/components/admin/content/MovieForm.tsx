"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Field, SelectField, TextAreaField, TextField, inputClass } from "@/components/admin/fields";
import { buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useToast } from "@/components/ui/Toast";
import { useUnsavedWarning } from "@/hooks/useUnsavedWarning";
import { adminApi } from "@/lib/api/adminApi";
import { streamApi } from "@/lib/api/streamApi";
import { validateVideoFile, MAX_VIDEO_MB } from "@/lib/adminSeries";
import { buildMovieForm, emptyMovieValues, validateMovie, type MovieValues } from "@/lib/admin/movieForm";
import { describeError, isCancel, toAdminError } from "@/lib/admin/errors";
import { MATURITY_RATINGS } from "@/lib/seriesTypes";
import type { AdminMovie } from "@/types/admin";
import Progress from "./Progress";

const valuesOf = (m: AdminMovie): MovieValues => ({
  title: m.title, description: m.description, longDescription: m.longDescription ?? "", poster: m.poster ?? "", backdrop: m.backdrop ?? "",
  year: String(m.year), rating: m.rating ?? "", duration: m.duration ?? "", genres: (m.genres ?? []).join(", "), cast: (m.cast ?? []).join(", "),
  director: m.director ?? "", language: m.language ?? "English", maturityRating: m.maturityRating, trailerUrl: m.trailerUrl ?? "",
  releaseDate: m.releaseDate?.slice(0, 10) ?? "", match: String(m.match ?? 0), isNewRelease: !!m.isNewRelease, isTop10: !!m.isTop10,
});

/** The saved video, played through a short-lived signed link. No file path ever reaches the browser. */
function Preview({ movieId }: { movieId: string }) {
  const [src, setSrc] = useState("");
  const toast = useToast();
  if (src) return <video src={src} controls preload="metadata" className="w-full rounded-lg bg-black" />;
  return (
    <button type="button" className={buttonClass} onClick={async () => {
      try {
        setSrc((await streamApi.mint({ contentId: movieId, preview: true })).url);
      } catch (error) {
        toast.error(toAdminError(error).message);
      }
    }}>Preview video</button>
  );
}

export default function MovieForm({ movie, onSaved }: { movie?: AdminMovie; onSaved?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [initial, setInitial] = useState(() => (movie ? valuesOf(movie) : emptyMovieValues()));
  const [values, setValues] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [percent, setPercent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirty = !!file || JSON.stringify(values) !== JSON.stringify(initial);
  useUnsavedWarning(dirty || busy);
  useEffect(() => () => controller.current?.abort(), []);

  const bind = (key: keyof MovieValues) => ({
    id: `movie-${key}`,
    value: values[key] as string,
    error: errors[key],
    onChange: (e: { target: { value: string } }) => {
      setValues((v) => ({ ...v, [key]: e.target.value }));
      if (errors[key]) setErrors((prev) => ({ ...prev, [key]: "" }));
    },
  });

  const save = async (publish: boolean) => {
    if (busy) return;
    const found = validateMovie(values);
    const fileError = validateVideoFile(file, { required: !movie });
    if (fileError) found.video = fileError;
    setErrors(found);
    if (Object.keys(found).length) return toast.error("Check the highlighted fields");

    controller.current = new AbortController();
    setBusy(true);
    if (file) setPercent(0);
    let savedId: string | null = null;
    try {
      savedId = await adminApi.saveMovie(movie?.id ?? null, buildMovieForm(values, file, { draft: !movie }), controller.current.signal, file ? setPercent : undefined);
      if (publish) await adminApi.publishMovie(savedId, true);
      toast.success(publish ? "Saved and published" : movie ? "Saved" : "Saved as a draft");
    } catch (cause) {
      if (isCancel(cause)) toast.info("Upload cancelled");
      else {
        const failed = toAdminError(cause);
        if (failed.fields) setErrors(failed.fields);
        // Saved but not published: say so, the movie is safe as a draft.
        toast.error(savedId ? `Saved as a draft. ${failed.message}` : describeError(failed));
      }
    } finally {
      setBusy(false);
      setPercent(null);
    }
    if (!savedId) return;
    setInitial(values); // saved: nothing left to warn about
    setFile(null);
    if (fileInput.current) fileInput.current.value = "";
    if (movie) onSaved?.();
    else router.push(`/admin/movies/${savedId}`);
  };

  return (
    <form noValidate className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(false); }}>
      <fieldset disabled={busy} className="contents">
        <TextField label="Title" {...bind("title")} className="md:col-span-2" />
        <TextAreaField label="Short description" {...bind("description")} className="md:col-span-2" />
        <TextAreaField label="Long description (optional)" {...bind("longDescription")} className="md:col-span-2" />
        <TextField label="Poster link" {...bind("poster")} inputMode="url" />
        <TextField label="Backdrop link" {...bind("backdrop")} inputMode="url" />
        <TextField label="Year" {...bind("year")} inputMode="numeric" />
        <TextField label="Age rating (PG-13, TV-MA…)" {...bind("rating")} />
        <TextField label="Duration (e.g. 2h 10m)" {...bind("duration")} />
        <SelectField label="Maturity rating" {...bind("maturityRating")}>
          {MATURITY_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
        </SelectField>
        <TextField label="Genres (comma separated)" {...bind("genres")} />
        <TextField label="Cast (comma separated)" {...bind("cast")} />
        <TextField label="Director (optional)" {...bind("director")} />
        <TextField label="Language" {...bind("language")} />
        <TextField label="Trailer link (optional)" {...bind("trailerUrl")} inputMode="url" />
        <TextField label="Release date (optional)" type="date" {...bind("releaseDate")} />
        <div className="flex flex-wrap gap-4 md:col-span-2">
          {(["isNewRelease", "isTop10"] as const).map((key) => (
            <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="size-5" checked={values[key]} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.checked }))} />
              {key === "isTop10" ? "Top 10" : "New release"}
            </label>
          ))}
        </div>
        <Field htmlFor="movie-video" label={movie ? "Replace video (optional)" : "Video file"} error={errors.video} hint={`mp4, webm, mov, mkv or mpeg, up to ${MAX_VIDEO_MB} MB`} className="md:col-span-2">
          <input ref={fileInput} id="movie-video" type="file" accept="video/*" className={inputClass} onChange={(e) => {
            const chosen = e.target.files?.[0] ?? null;
            setFile(chosen);
            setErrors((prev) => ({ ...prev, video: (chosen && validateVideoFile(chosen, { required: false })) || "" }));
          }} />
        </Field>
      </fieldset>
      {movie?.hasVideo && <div className="md:col-span-2"><Preview movieId={movie.id} /></div>}
      {percent !== null && <div className="md:col-span-2"><Progress percent={percent} /></div>}
      <div className="flex flex-wrap gap-2 md:col-span-2">
        <button type="submit" className={movie ? dangerButtonClass : buttonClass} disabled={busy}>{busy ? "Saving…" : movie ? "Save changes" : "Save as draft"}</button>
        {!movie && <button type="button" className={dangerButtonClass} disabled={busy} onClick={() => save(true)}>Save and publish</button>}
        {busy && percent !== null && <button type="button" className={buttonClass} onClick={() => controller.current?.abort()}>Cancel upload</button>}
      </div>
    </form>
  );
}
