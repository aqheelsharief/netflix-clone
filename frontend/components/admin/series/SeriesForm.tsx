"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { SelectField, TextAreaField, TextField, primaryButton } from "@/components/admin/fields";
import { useToast } from "@/components/ui/Toast";
import { getApiError } from "@/lib/api/apiError";
import { seriesAdminApi } from "@/lib/api/seriesAdminApi";
import { emptySeriesValues, seriesBody, seriesToValues, validateSeries, type FieldErrors, type SeriesFormValues } from "@/lib/adminSeries";
import { MATURITY_RATINGS, type AdminSeries } from "@/lib/seriesTypes";

type Props = { initial?: AdminSeries; submitLabel?: string; onSaved: (series: AdminSeries) => void };

/* Create (no `initial`) or edit one series. Publishing has its own button: this form never touches isPublished. */
export default function SeriesForm({ initial, submitLabel, onSaved }: Props) {
  const toast = useToast();
  const [values, setValues] = useState<SeriesFormValues>(() => (initial ? seriesToValues(initial) : emptySeriesValues()));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  const set = (key: keyof SeriesFormValues) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = validateSeries(values);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const saved = initial ? await seriesAdminApi.update(initial.id, seriesBody(values)) : await seriesAdminApi.create(seriesBody(values));
      toast.success(initial ? "Series saved" : "Series created as a draft");
      onSaved(saved);
    } catch (error) {
      const info = getApiError(error);
      if (info.fields) setErrors(info.fields); // 400 per-field messages and the 409 duplicate title/year
      else toast.error(info.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4 md:grid-cols-2">
      <TextField id="title" label="Title" value={values.title} onChange={set("title")} error={errors.title} maxLength={120} className="md:col-span-2" />
      <TextAreaField id="description" label="Short description" value={values.description} onChange={set("description")} error={errors.description} maxLength={500} className="md:col-span-2" />
      <TextAreaField id="longDescription" label="Long description (optional)" value={values.longDescription} onChange={set("longDescription")} error={errors.longDescription} maxLength={3000} className="md:col-span-2" />
      <TextField id="poster" label="Poster link" value={values.poster} onChange={set("poster")} error={errors.poster} placeholder="https://…" inputMode="url" />
      <TextField id="backdrop" label="Backdrop link" value={values.backdrop} onChange={set("backdrop")} error={errors.backdrop} placeholder="https://…" inputMode="url" />
      <TextField id="releaseYear" label="Release year" value={values.releaseYear} onChange={set("releaseYear")} error={errors.releaseYear} inputMode="numeric" />
      <SelectField id="maturityRating" label="Maturity rating" value={values.maturityRating} onChange={set("maturityRating")} error={errors.maturityRating}>
        {MATURITY_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
      </SelectField>
      <TextField id="genres" label="Genres" value={values.genres} onChange={set("genres")} error={errors.genres} hint="Comma separated, up to 8" />
      <TextField id="cast" label="Cast" value={values.cast} onChange={set("cast")} error={errors.cast} hint="Comma separated" />
      <TextField id="language" label="Language (optional)" value={values.language} onChange={set("language")} error={errors.language} />
      <TextField id="creator" label="Creator (optional)" value={values.creator} onChange={set("creator")} error={errors.creator} />
      <TextField id="trailerUrl" label="Trailer link (optional)" value={values.trailerUrl} onChange={set("trailerUrl")} error={errors.trailerUrl} placeholder="https://…" className="md:col-span-2" inputMode="url" />
      <div className="md:col-span-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {submitLabel ?? (initial ? "Save changes" : "Create series")}
        </button>
      </div>
    </form>
  );
}
