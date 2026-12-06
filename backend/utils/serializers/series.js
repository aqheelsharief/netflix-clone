// One small function per response shape (doc 4 rule 4). Viewer shapes never carry createdBy, views or unpublished
// children; nothing here ever returns a raw Mongoose document.
const id = (value) => (value === null || value === undefined ? null : String(value));
const iso = (value) => (value ? new Date(value).toISOString() : null);

export const toSeriesCard = (series) => ({
  kind: "series",
  id: id(series._id),
  title: series.title,
  description: series.description,
  poster: series.poster,
  backdrop: series.backdrop,
  genres: series.genres ?? [],
  releaseYear: series.releaseYear,
  maturityRating: series.maturityRating,
  match: series.match ?? 0,
  isNewRelease: Boolean(series.isNewRelease),
  isTop10: Boolean(series.isTop10),
  ...(series.seasonCount !== undefined ? { seasonCount: series.seasonCount } : {}),
  ...(series.episodeCount !== undefined ? { episodeCount: series.episodeCount } : {}),
});

export const toSeriesDetail = (series, extra = {}) => ({
  ...toSeriesCard(series),
  longDescription: series.longDescription ?? "",
  cast: series.cast ?? [],
  language: series.language,
  creator: series.creator ?? "",
  trailerUrl: series.trailerUrl ?? "",
  status: series.status,
  ...extra,
});

export const toAdminSeries = (series, counts = {}) => ({
  id: id(series._id),
  title: series.title,
  description: series.description,
  longDescription: series.longDescription ?? "",
  poster: series.poster,
  backdrop: series.backdrop,
  genres: series.genres ?? [],
  cast: series.cast ?? [],
  releaseYear: series.releaseYear,
  maturityRating: series.maturityRating,
  language: series.language,
  creator: series.creator ?? "",
  trailerUrl: series.trailerUrl ?? "",
  status: series.status,
  match: series.match ?? 0,
  isNewRelease: Boolean(series.isNewRelease),
  isTop10: Boolean(series.isTop10),
  views: series.views ?? 0,
  isPublished: Boolean(series.isPublished),
  publishedAt: iso(series.publishedAt),
  createdAt: iso(series.createdAt),
  updatedAt: iso(series.updatedAt),
  seasonCount: counts.seasonCount ?? 0,
  episodeCount: counts.episodeCount ?? 0,
  publishedEpisodeCount: counts.publishedEpisodeCount ?? 0,
});

// Viewer: published seasons with their visible episode count (listVisibleSeasons output).
export const toSeasonSummary = (season) => ({
  id: id(season._id),
  seriesId: id(season.series),
  seasonNumber: season.seasonNumber,
  title: season.title || `Season ${season.seasonNumber}`,
  description: season.description ?? "",
  poster: season.poster ?? "",
  releaseDate: iso(season.releaseDate),
  episodeCount: season.episodeCount ?? 0,
});

export const toAdminSeason = (season, counts = {}) => ({
  id: id(season._id),
  seriesId: id(season.series),
  seasonNumber: season.seasonNumber,
  title: season.title ?? "",
  description: season.description ?? "",
  poster: season.poster ?? "",
  releaseDate: iso(season.releaseDate),
  isPublished: Boolean(season.isPublished),
  createdAt: iso(season.createdAt),
  updatedAt: iso(season.updatedAt),
  episodeCount: counts.episodeCount ?? 0,
  publishedEpisodeCount: counts.publishedEpisodeCount ?? 0,
});
