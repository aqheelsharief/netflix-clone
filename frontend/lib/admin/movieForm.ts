// The movie form as data: values, checks that save a round trip, and the multipart body. Pure, so it is tested.
// The server stays the authority: its `fields` errors are shown the same way.
export type MovieValues = {
  title: string; description: string; longDescription: string; poster: string; backdrop: string; year: string; rating: string;
  duration: string; genres: string; cast: string; director: string; language: string; maturityRating: string; trailerUrl: string;
  releaseDate: string; match: string; isNewRelease: boolean; isTop10: boolean;
};

export const emptyMovieValues = (): MovieValues => ({
  title: "", description: "", longDescription: "", poster: "", backdrop: "", year: String(new Date().getFullYear()), rating: "",
  duration: "", genres: "", cast: "", director: "", language: "English", maturityRating: "13+", trailerUrl: "",
  releaseDate: "", match: "0", isNewRelease: false, isTop10: false,
});

/** What the backend refuses to store empty (movie.controller createMovie). */
export const REQUIRED = ["title", "description", "year", "rating", "duration", "poster", "backdrop"] as const;

export const validateMovie = (v: MovieValues): Record<string, string> => {
  const errors: Record<string, string> = {};
  for (const key of REQUIRED) if (!v[key].trim()) errors[key] = "Required";
  const year = Number(v.year);
  if (!errors.year && !(Number.isInteger(year) && year >= 1880 && year <= 2200)) errors.year = "Enter a four digit year";
  return errors;
};

const list = (value: string) => JSON.stringify(value.split(",").map((s) => s.trim()).filter(Boolean));

/** `draft` is only given when creating; an edit never changes the published state (that has its own button). */
export const buildMovieForm = (v: MovieValues, file: File | null, { draft }: { draft?: boolean } = {}): FormData => {
  const form = new FormData();
  for (const [key, value] of Object.entries(v)) {
    if (typeof value === "boolean") form.append(key, String(value));
    else if (key === "genres" || key === "cast") form.append(key, list(value));
    else form.append(key, value.trim());
  }
  if (draft) form.append("isPublished", "false");
  if (file) form.append("video", file, file.name);
  return form;
};
