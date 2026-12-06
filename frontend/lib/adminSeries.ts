import type { AdminEpisode, AdminSeries } from "@/lib/seriesTypes";
import type { AdminSeriesBody } from "@/lib/api/seriesAdminApi";

/*
| Form helpers for the series admin pages. The rules mirror the backend zod schemas (validators/series.schema.js)
| so the admin sees a message next to the field before the request is sent. The server stays the authority:
| its `fields` map (getApiError(e).fields) is shown the same way.
*/
export type FieldErrors = Record<string, string>;

export const MAX_VIDEO_MB = 100; // upload.middleware.js: fileSize 100MB
export const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mov", ".mkv", ".mpeg"];

const isHttpUrl = (value: string) => {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

const splitList = (value: string): string[] => value.split(",").map((s) => s.trim()).filter(Boolean);

// ---------------- series ----------------
export type SeriesFormValues = {
  title: string;
  description: string;
  longDescription: string;
  poster: string;
  backdrop: string;
  genres: string;
  cast: string;
  releaseYear: string;
  maturityRating: string;
  language: string;
  creator: string;
  trailerUrl: string;
};

export const emptySeriesValues = (): SeriesFormValues => ({
  title: "", description: "", longDescription: "", poster: "", backdrop: "", genres: "", cast: "",
  releaseYear: String(new Date().getFullYear()), maturityRating: "13+", language: "", creator: "", trailerUrl: "",
});

export const seriesToValues = (s: AdminSeries): SeriesFormValues => ({
  title: s.title, description: s.description, longDescription: s.longDescription ?? "", poster: s.poster, backdrop: s.backdrop,
  genres: (s.genres ?? []).join(", "), cast: (s.cast ?? []).join(", "), releaseYear: String(s.releaseYear),
  maturityRating: s.maturityRating, language: s.language ?? "", creator: s.creator ?? "", trailerUrl: s.trailerUrl ?? "",
});

export const validateSeries = (v: SeriesFormValues): FieldErrors => {
  const e: FieldErrors = {};
  if (!v.title.trim()) e.title = "Title is required";
  else if (v.title.trim().length > 120) e.title = "Title must be at most 120 characters";
  if (!v.description.trim()) e.description = "Description is required";
  else if (v.description.trim().length > 500) e.description = "Description must be at most 500 characters";
  if (v.longDescription.trim().length > 3000) e.longDescription = "Long description must be at most 3000 characters";
  if (!isHttpUrl(v.poster.trim())) e.poster = "Enter a full http(s) link";
  if (!isHttpUrl(v.backdrop.trim())) e.backdrop = "Enter a full http(s) link";
  if (v.trailerUrl.trim() && !isHttpUrl(v.trailerUrl.trim())) e.trailerUrl = "Enter a full http(s) link";
  const year = Number(v.releaseYear);
  if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 2) e.releaseYear = `Year must be 1900 to ${new Date().getFullYear() + 2}`;
  if (splitList(v.genres).length > 8) e.genres = "At most 8 genres";
  if (splitList(v.cast).length > 30) e.cast = "At most 30 cast members";
  return e;
};

export const seriesBody = (v: SeriesFormValues): AdminSeriesBody => ({
  title: v.title.trim(),
  description: v.description.trim(),
  longDescription: v.longDescription.trim() || undefined,
  poster: v.poster.trim(),
  backdrop: v.backdrop.trim(),
  genres: splitList(v.genres),
  cast: splitList(v.cast),
  releaseYear: Number(v.releaseYear),
  maturityRating: v.maturityRating,
  language: v.language.trim() || undefined,
  creator: v.creator.trim() || undefined,
  trailerUrl: v.trailerUrl.trim() || undefined,
});

// ---------------- season ----------------
export const validateSeasonNumber = (value: string): string | null => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 99 ? null : "Season number must be a whole number from 1 to 99";
};

// ---------------- episode ----------------
export type EpisodeFormValues = {
  episodeNumber: string;
  title: string;
  description: string;
  durationSec: string;
  thumbnail: string;
  introStartSec: string;
  introEndSec: string;
};

export const emptyEpisodeValues = (nextNumber: number): EpisodeFormValues => ({
  episodeNumber: String(nextNumber), title: "", description: "", durationSec: "", thumbnail: "", introStartSec: "", introEndSec: "",
});

export const episodeToValues = (e: AdminEpisode): EpisodeFormValues => ({
  episodeNumber: String(e.episodeNumber), title: e.title, description: e.description ?? "", durationSec: String(e.durationSec),
  thumbnail: e.thumbnail, introStartSec: e.introStartSec == null ? "" : String(e.introStartSec), introEndSec: e.introEndSec == null ? "" : String(e.introEndSec),
});

export const validateVideoFile = (file: File | null, { required }: { required: boolean }): string | null => {
  if (!file) return required ? "Choose a video file" : null;
  const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!VIDEO_EXTENSIONS.includes(ext)) return `Use one of: ${VIDEO_EXTENSIONS.join(", ")}`;
  if (file.size > MAX_VIDEO_MB * 1024 * 1024) return `File is larger than ${MAX_VIDEO_MB} MB`;
  return null;
};

export const validateEpisode = (v: EpisodeFormValues, file: File | null, { creating }: { creating: boolean }): FieldErrors => {
  const e: FieldErrors = {};
  const num = Number(v.episodeNumber);
  if (!Number.isInteger(num) || num < 1 || num > 999) e.episodeNumber = "Episode number must be a whole number from 1 to 999";
  if (!v.title.trim()) e.title = "Title is required";
  else if (v.title.trim().length > 150) e.title = "Title must be at most 150 characters";
  if (v.description.trim().length > 1500) e.description = "Description must be at most 1500 characters";
  const dur = Number(v.durationSec);
  if (v.durationSec.trim() === "" || !Number.isFinite(dur) || dur < 1 || dur > 86400) e.durationSec = "Duration in seconds, from 1 to 86400";
  if (!isHttpUrl(v.thumbnail.trim())) e.thumbnail = "Enter a full http(s) link";
  const a = v.introStartSec.trim() === "" ? null : Number(v.introStartSec);
  const b = v.introEndSec.trim() === "" ? null : Number(v.introEndSec);
  if (a !== null && !(Number.isFinite(a) && a >= 0)) e.introStartSec = "Must be 0 or more";
  if (b !== null && !(Number.isFinite(b) && b >= 0)) e.introEndSec = "Must be 0 or more";
  if (!e.introStartSec && !e.introEndSec) {
    if ((a === null) !== (b === null)) e.introEndSec = "Set both the intro start and end, or neither";
    else if (a !== null && b !== null) {
      if (b <= a) e.introEndSec = "Intro end must be after the intro start";
      else if (Number.isFinite(dur) && b > dur) e.introEndSec = "Intro must end inside the episode";
    }
  }
  const fileError = validateVideoFile(file, { required: creating });
  if (fileError) e.video = fileError;
  return e;
};

/** Text fields as strings and the file under the exact name the server expects: "video". */
export const buildEpisodeForm = (v: EpisodeFormValues, file: File | null, { creating }: { creating: boolean }): FormData => {
  const form = new FormData();
  form.append("episodeNumber", v.episodeNumber.trim());
  form.append("title", v.title.trim());
  form.append("durationSec", v.durationSec.trim());
  form.append("thumbnail", v.thumbnail.trim());
  if (v.description.trim() || !creating) form.append("description", v.description.trim());
  if (v.introStartSec.trim()) form.append("introStartSec", v.introStartSec.trim());
  if (v.introEndSec.trim()) form.append("introEndSec", v.introEndSec.trim());
  if (file) form.append("video", file, file.name);
  return form;
};

/** Reads the real length of a chosen video in the browser (no upload). Resolves null when the browser cannot decode it. */
export const readVideoDuration = (file: File): Promise<number | null> =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const finish = (value: number | null) => {
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      resolve(value);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? Math.round(video.duration) : null);
    video.onerror = () => finish(null);
    video.src = url;
  });
