import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import Watchlist from "../models/Watchlist.js";
import { visibleSeriesIds, seriesViewerFilter } from "./visibilityService.js";
import { getSeriesWatchSignals } from "./progressService.js";
import escapeRegex from "../utils/escapeRegex.js";

/*
| Series in search and in the recommendation home (Task 5). Deliberately SEPARATE from the Task 1 movie engine
| (scoring, taste profile, Groq ranking stay untouched and movie-only): series get their own search hits and ONE extra
| row, built from plain genre overlap + popularity. No AI, so it can never fail because of a model; and every
| result is visibility + maturity filtered in the query itself.
*/
const defaults = { Series, Season, Episode, PlaybackProgress, Watchlist };

// "series" item in the same whitelist spirit as presenter.toItem: no createdBy, no views, no files.
export const toSeriesItem = (series, extras = {}) => ({
  id: String(series._id),
  kind: "series",
  contentType: "series",
  title: series.title,
  description: series.description,
  poster: series.poster,
  backdrop: series.backdrop,
  year: series.releaseYear,
  genres: Array.isArray(series.genres) ? series.genres : [],
  cast: Array.isArray(series.cast) ? series.cast.slice(0, 5) : [],
  language: series.language,
  maturityRating: series.maturityRating,
  isNew: Boolean(series.isNewRelease),
  isTop10: Boolean(series.isTop10),
  feedback: { sentiment: null, watched: false },
  ...extras,
});

// Order: exact title, then prefix, then contains, then views, then _id (stable pages).
const titleRank = (title, q) => {
  const t = String(title).toLowerCase();
  const needle = q.toLowerCase();
  return t === needle ? 0 : t.startsWith(needle) ? 1 : t.includes(needle) ? 2 : 3;
};

export const searchSeries = async (profile, query, { limit = 20, models = defaults, now = new Date() } = {}) => {
  const q = String(query ?? "").trim();
  if (!q) return [];
  const ids = await visibleSeriesIds(models, now);
  if (!ids.length) return [];
  const regex = { $regex: escapeRegex(q), $options: "i" };
  const rows = await models.Series.find({
    ...seriesViewerFilter(profile),
    _id: { $in: ids },
    $or: [{ title: regex }, { genres: regex }, { cast: regex }, { creator: regex }],
  })
    .limit(100)
    .lean();
  rows.sort((a, b) => titleRank(a.title, q) - titleRank(b.title, q) || (b.views ?? 0) - (a.views ?? 0) || String(a._id).localeCompare(String(b._id)));
  return rows.slice(0, limit).map((row) => toSeriesItem(row));
};

// One home row: genres of what this profile watched / finished / listed decide the score; popularity breaks ties.
// Cold start (no signals) = "Popular series". Returns null when there is nothing to show.
export const seriesHomeRow = async (profile, { limit = 12, models = defaults, now = new Date() } = {}) => {
  const [signals, listed, ids] = await Promise.all([
    getSeriesWatchSignals(models, profile._id),
    models.Watchlist.find({ profile: profile._id, series: { $ne: null } }).select("series").lean(),
    visibleSeriesIds(models, now),
  ]);
  if (!ids.length) return null;

  const done = new Set(signals.completed.map(String));
  const started = new Set(signals.inProgress.map((row) => String(row.contentId)));
  const inList = new Set(listed.map((row) => String(row.series)));
  const seedIds = [...new Set([...done, ...started, ...inList])];

  const weights = new Map();
  if (seedIds.length) {
    const seeds = await models.Series.find({ _id: { $in: seedIds } }).select("genres").lean();
    for (const seed of seeds) {
      const w = done.has(String(seed._id)) ? 2 : started.has(String(seed._id)) ? 1.5 : 1;
      for (const genre of seed.genres ?? []) weights.set(genre.toLowerCase(), (weights.get(genre.toLowerCase()) ?? 0) + w);
    }
  }

  const exclude = new Set([...done, ...started, ...inList]); // already finished, already in Continue Watching, already in My List
  const candidates = await models.Series.find({
    ...seriesViewerFilter(profile),
    _id: { $in: ids.filter((id) => !exclude.has(id)) },
  })
    .limit(200)
    .lean();
  if (!candidates.length) return null;

  const score = (row) => (row.genres ?? []).reduce((sum, g) => sum + (weights.get(g.toLowerCase()) ?? 0), 0);
  const ranked = candidates
    .map((row) => ({ row, s: score(row) }))
    .sort((a, b) => b.s - a.s || (b.row.views ?? 0) - (a.row.views ?? 0) || String(a.row._id).localeCompare(String(b.row._id)));
  const personal = ranked.some((entry) => entry.s > 0);
  return {
    key: personal ? "series_picks" : "series_popular",
    title: personal ? "Series you might like" : "Popular series",
    items: ranked.slice(0, limit).map((entry) => toSeriesItem(entry.row)),
  };
};
