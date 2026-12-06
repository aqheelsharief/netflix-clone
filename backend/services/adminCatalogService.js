import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import HttpError from "../utils/HttpError.js";

const defaults = { Series, Season, Episode };

// ---------- counts (computed on read, never stored) ----------
// Admin counts count FLAGS (drafts included for the totals); viewers get release-date-aware counts from visibilityService.
export const seriesCounts = async (models, seriesIds) => {
  const out = new Map(seriesIds.map((id) => [String(id), { seasonCount: 0, episodeCount: 0, publishedEpisodeCount: 0 }]));
  if (!seriesIds.length) return out;
  const [seasons, episodes] = await Promise.all([
    models.Season.find({ series: { $in: seriesIds } }).select("series").lean(),
    models.Episode.find({ series: { $in: seriesIds } }).select("series isPublished").lean(),
  ]);
  for (const season of seasons) out.get(String(season.series)).seasonCount += 1;
  for (const episode of episodes) {
    const row = out.get(String(episode.series));
    row.episodeCount += 1;
    if (episode.isPublished) row.publishedEpisodeCount += 1;
  }
  return out;
};

export const seasonCounts = async (models, seasonIds) => {
  const out = new Map(seasonIds.map((id) => [String(id), { episodeCount: 0, publishedEpisodeCount: 0 }]));
  if (!seasonIds.length) return out;
  const episodes = await models.Episode.find({ season: { $in: seasonIds } }).select("season isPublished").lean();
  for (const episode of episodes) {
    const row = out.get(String(episode.season));
    row.episodeCount += 1;
    if (episode.isPublished) row.publishedEpisodeCount += 1;
  }
  return out;
};

// ---------- publish rules (409 PUBLISH_BLOCKED naming what is missing) ----------
const blocked = (message) => new HttpError(409, message, "PUBLISH_BLOCKED");

export const assertCanPublishEpisode = (episode) => {
  const missing = [];
  if (!episode.videoUrl) missing.push("a video");
  if (!(episode.durationSec > 0)) missing.push("a duration greater than 0");
  if (missing.length) throw blocked(`Episode cannot be published: it needs ${missing.join(" and ")}.`);
};

export const assertCanPublishSeason = async (season, models = defaults) => {
  const n = await models.Episode.countDocuments({ season: season._id, isPublished: true });
  if (!n) throw blocked("Season cannot be published: it needs at least one published episode.");
};

export const assertCanPublishSeries = async (series, models = defaults) => {
  const seasons = await models.Season.find({ series: series._id, isPublished: true }).select("_id").lean();
  if (!seasons.length) throw blocked("Series cannot be published: it needs at least one published season.");
  const n = await models.Episode.countDocuments({ series: series._id, season: { $in: seasons.map((s) => s._id) }, isPublished: true });
  if (!n) throw blocked("Series cannot be published: its published seasons have no published episode.");
};

// ---------- duplicate pre-checks (the unique index is the real guard; these give the nicer message) ----------
export const assertSeriesUnique = async ({ title, releaseYear, excludeId }, models = defaults) => {
  let query = models.Series.findOne({ title, releaseYear });
  if (typeof query.collation === "function") query = query.collation({ locale: "en", strength: 2 }); // same case-insensitive rule as the index
  const found = await query.lean();
  if (found && String(found._id) !== String(excludeId)) {
    throw new HttpError(409, `"${title}" (${releaseYear}) already exists`, "CONFLICT", { fields: { title: "A series with this title and year already exists" } });
  }
};

export const assertSeasonNumberFree = async (seriesId, seasonNumber, models = defaults) => {
  if (await models.Season.findOne({ series: seriesId, seasonNumber }).lean()) {
    throw new HttpError(409, `Season ${seasonNumber} already exists`, "CONFLICT", { fields: { seasonNumber: "Already exists" } });
  }
};

export const assertEpisodeNumberFree = async (seasonId, episodeNumber, seasonNumber, excludeId, models = defaults) => {
  const found = await models.Episode.findOne({ season: seasonId, episodeNumber }).lean();
  if (found && String(found._id) !== String(excludeId)) {
    throw new HttpError(409, `Episode ${episodeNumber} already exists in season ${seasonNumber}`, "CONFLICT", { fields: { episodeNumber: "Already exists" } });
  }
};

// ---------- allow-lists: the controller builds updates field by field, never from req.body wholesale ----------
export const pick = (source, keys) => {
  const out = {};
  for (const key of keys) if (source[key] !== undefined) out[key] = source[key];
  return out;
};
export const SERIES_FIELDS = ["title", "description", "longDescription", "poster", "backdrop", "genres", "cast", "releaseYear", "maturityRating", "language", "creator", "trailerUrl", "status", "match", "isNewRelease", "isTop10"];
export const SEASON_FIELDS = ["title", "description", "poster", "releaseDate"];
export const EPISODE_FIELDS = ["episodeNumber", "title", "description", "durationSec", "thumbnail", "releaseDate", "introStartSec", "introEndSec"];

export const logAdmin = (action, req, targetId) => console.log(`[series-admin] ${action} ${req.user?._id} ${targetId}`);
