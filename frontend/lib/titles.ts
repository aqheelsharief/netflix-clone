import type { Movie } from "@/lib/movie";
import type { SeriesCard, TitleSummary } from "@/lib/seriesTypes";

/*
| The ONLY place that builds a link for a title (doc 5: no hard-coded movie/series links anywhere else).
| Movies still open the detail modal on the home page, so their "href" is the watch page; a series has a real page.
*/
export const titleHref = (item: { kind: "movie" | "series"; id: string }): string =>
  item.kind === "series" ? `/series/${item.id}` : `/watch/${item.id}`;

export const episodeHref = (episodeId: string): string => `/watch/episode/${episodeId}`;
export const seasonHref = (seriesId: string, seasonNumber: number): string => `/series/${seriesId}/season/${seasonNumber}`;

export const seriesToTitle = (series: SeriesCard): TitleSummary => ({
  kind: "series",
  id: series.id,
  title: series.title,
  description: series.description,
  poster: series.poster,
  backdrop: series.backdrop,
  genres: series.genres ?? [],
  maturityRating: series.maturityRating,
  year: series.releaseYear,
  seasonCount: series.seasonCount,
});

/*
| Existing components (MovieCard, MovieRow) take a Movie. A series card is drawn by the same component:
| this adapter maps a TitleSummary onto the Movie fields and keeps `kind` so the card can show its badge.
*/
export const titleToMovie = (title: TitleSummary): Movie => ({
  id: title.id,
  title: title.title,
  description: title.description ?? "",
  longDescription: title.description ?? "",
  backdrop: title.backdrop,
  poster: title.poster,
  year: title.year ?? 0,
  rating: title.maturityRating ?? "",
  duration: title.kind === "series" && title.seasonCount ? `${title.seasonCount} Season${title.seasonCount === 1 ? "" : "s"}` : "",
  genres: title.genres,
  cast: [],
  match: 0,
  kind: title.kind,
  seasonCount: title.seasonCount,
});
