import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import Watchlist from "../models/Watchlist.js";
import HttpError from "../utils/HttpError.js";
import { canProfileWatch } from "../utils/maturity.js";
import { visibleSeriesIds } from "./visibilityService.js";
import { toSeriesCard } from "../utils/serializers/index.js";

/*
| "My List" for movies AND series (S-watchlist). Items that became unpublished, hidden or restricted for the
| profile are OMITTED on read, never deleted: they come back when the title does.
*/
const defaults = { Movie, Series, Season, Episode, Watchlist };

export const WATCHLIST_KINDS = ["all", "movie", "series"];

const movieCard = (movie, addedAt) => ({
  kind: "movie",
  id: String(movie._id),
  title: movie.title,
  poster: movie.poster,
  backdrop: movie.backdrop,
  genres: movie.genres ?? [],
  year: movie.year,
  maturityRating: movie.maturityRating,
  addedAt,
});

// 404 when it is not visible (a draft, a series without a visible episode), 403 CONTENT_RESTRICTED when it is visible
// but above the profile's limit. Same order as everywhere else: hidden beats restricted.
export const loadWatchable = async (kind, id, profile, { models = defaults, now = new Date() } = {}) => {
  if (kind === "series") {
    const series = await models.Series.findById(id).lean();
    const visible = series && series.isPublished === true && (await visibleSeriesIds(models, now)).includes(String(series._id));
    if (!visible) throw new HttpError(404, "Series not found", "NOT_FOUND");
    if (!canProfileWatch(profile, series.maturityRating)) {
      throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
    }
    return series;
  }
  const movie = await models.Movie.findOne({ _id: id, isPublished: true });
  if (!movie) throw new HttpError(404, "Movie not found", "NOT_FOUND");
  if (!canProfileWatch(profile, movie.maturityRating)) {
    throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
  }
  return movie;
};

export const listWatchlist = async (profile, { kind = "all", models = defaults, now = new Date() } = {}) => {
  const rows = await models.Watchlist.find({ profile: profile._id }).sort({ addedAt: -1, _id: -1 }).lean();
  const movieRows = kind === "series" ? [] : rows.filter((row) => row.movie);
  const seriesRows = kind === "movie" ? [] : rows.filter((row) => row.series);

  const [movies, seriesList, visibleIds] = await Promise.all([
    movieRows.length ? models.Movie.find({ _id: { $in: movieRows.map((r) => r.movie) }, isPublished: true }).select("-videoUrl").lean() : [],
    seriesRows.length ? models.Series.find({ _id: { $in: seriesRows.map((r) => r.series) }, isPublished: true }).lean() : [],
    seriesRows.length ? visibleSeriesIds(models, now) : [],
  ]);
  const movieById = new Map(movies.filter((m) => canProfileWatch(profile, m.maturityRating)).map((m) => [String(m._id), m]));
  const visible = new Set(visibleIds);
  const seriesById = new Map(
    seriesList.filter((s) => visible.has(String(s._id)) && canProfileWatch(profile, s.maturityRating)).map((s) => [String(s._id), s]),
  );

  const items = [];
  const legacy = []; // the old response: [{ _id, profile, movie, addedAt }] (movies only)
  for (const row of rows) {
    if (row.movie && movieById.has(String(row.movie)) && kind !== "series") {
      const movie = movieById.get(String(row.movie));
      items.push(movieCard(movie, row.addedAt));
      legacy.push({ _id: row._id, profile: row.profile, movie, addedAt: row.addedAt });
    } else if (row.series && seriesById.has(String(row.series)) && kind !== "movie") {
      items.push({ ...toSeriesCard(seriesById.get(String(row.series))), addedAt: row.addedAt });
    }
  }
  return { items, legacy };
};
