import type { Movie } from "@/lib/movie";
import type { RecItem } from "@/lib/types";

// The ONE place that turns a recommendation item into the Movie shape the cards already accept,
// so MovieCard never learns about recommendation internals. matchPct and reason ride along as extras.
export const recToMovie = (item: RecItem): Movie => ({
  id: item.id,
  title: item.title,
  description: item.description ?? "",
  longDescription: item.description ?? "",
  backdrop: item.backdrop ?? "",
  poster: item.poster ?? "",
  year: item.year ?? 0,
  rating: item.rating ?? item.maturityRating ?? "",
  duration: item.duration ?? "",
  genres: item.genres ?? [],
  cast: item.cast ?? [],
  match: item.matchPct ?? 0,
  isNew: item.isNew ?? false,
  isTop10: item.isTop10 ?? false,
  matchPct: item.matchPct,
  reason: item.reason,
  // engine rows mark series with contentType, the series row and search hits with kind
  kind: (item.kind ?? item.contentType) === "series" ? "series" : undefined,
});
