/*
| The ONE place that decides what a recommendation card contains. Whitelist, not blacklist:
| a new Movie field never leaks by accident. Never videoUrl, never score parts, max 5 cast names.
*/
const asString = (value) => (value == null ? value : String(value));

export const toItem = (movie, extras = {}) => {
  const item = {
    id: String(movie._id),
    contentType: movie.contentType ?? "movie",
    title: movie.title,
    description: movie.description,
    poster: movie.poster,
    backdrop: movie.backdrop,
    year: movie.year,
    rating: movie.rating,
    duration: movie.duration,
    genres: Array.isArray(movie.genres) ? movie.genres : [],
    cast: Array.isArray(movie.cast) ? movie.cast.slice(0, 5) : [],
    language: movie.language,
    maturityRating: movie.maturityRating,
    isNew: !!movie.isNewRelease,
    isTop10: !!movie.isTop10,
  };
  if (Number.isFinite(extras.matchPct)) item.matchPct = extras.matchPct;
  if (typeof extras.reason === "string" && extras.reason) item.reason = extras.reason.slice(0, 80);
  item.feedback = {
    sentiment: extras.feedback?.sentiment ?? null,
    watched: !!extras.feedback?.watched,
  };
  return item;
};

export const rowTitle = (key, { source, profileName, seed } = {}) => {
  if (key === "top_picks") {
    return source === "cold_start" ? "Popular right now" : profileName ? `Top Picks for ${profileName}` : "Top Picks for You";
  }
  if (key.startsWith("because_watched")) return `Because you watched ${asString(seed?.title) ?? "this"}`;
  if (key.startsWith("because_liked")) return `Because you liked ${asString(seed?.title) ?? "this"}`;
  return "Recommended";
};
