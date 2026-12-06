import PlaybackProgress from "../models/PlaybackProgress.js";
import Movie from "../models/Movie.js";
import { env } from "../config/env.js";
import { RESUME_END_GUARD_SEC } from "../config/constants.js";
import { loadVisibleEpisode } from "./visibilityService.js";
import { resolveFirstEpisode, resolveNextEpisode, toEpisodeSummary } from "./episodeNavService.js";
import { canProfileWatch } from "../utils/maturity.js";
import { computeProgress, normalizeClientTs } from "../utils/progressMath.js";

/*
| Storage adapter. The save logic below talks to this tiny interface, so the
| "latest write wins" rules can be unit-tested with an in-memory store (no MongoDB).
*/
export const mongoProgressStore = {
  // Update ONLY if the stored save is not newer than this one (atomic, one query).
  updateIfNotNewer: (key, fields, clientTs) =>
    PlaybackProgress.findOneAndUpdate(
      { ...key, $or: [{ clientUpdatedAt: null }, { clientUpdatedAt: { $lte: clientTs } }] },
      { $set: fields },
      { new: true },
    ),
  find: (key) => PlaybackProgress.findOne(key),
  // Only the status, for "did this save change what we know about the viewer?" (recommendations).
  findStatus: (key) => PlaybackProgress.findOne(key).select("completed").lean(),
  create: (doc) => PlaybackProgress.create(doc),
};

const isDuplicateKey = (error) => error?.code === 11000;

/*
| Save one progress report.
|   { saved: true,  stale: false, progress }  stored
|   { saved: false, stale: true,  progress }  a NEWER save from another device/tab is stored; ignored
|   { saved: false, stale: false, progress: null }  too early (under the minimum) - nothing created
*/
export const saveProgress = async (
  store,
  // `series` (Task 5): the server-resolved series id of an EPISODE; stamped on the row. Never from the client.
  { user, profile, contentType, contentId, positionSec, durationSec, clientTs, sessionId = null, series = null },
  {
    now = new Date(),
    completePercent = env.PROGRESS_COMPLETE_PERCENT,
    minSaveSec = env.PROGRESS_MIN_SAVE_SEC,
    // Called ONLY when a row is created or its completed flag flips, never on a plain heartbeat
    // (a heartbeat every 15 s would clear the recommendation cache all the time).
    onSignalChanged = null,
  } = {},
) => {
  const computed = computeProgress({ positionSec, durationSec }, { completePercent });
  const ts = normalizeClientTs(clientTs, now);
  const key = { profile, contentType, contentId };

  const fields = {
    ...computed,
    hidden: false,
    lastPlayedAt: now,
    clientUpdatedAt: ts,
    lastSessionId: sessionId,
    completedAt: computed.completed ? now : null,
    ...(series ? { series } : {}),
  };

  const before = onSignalChanged ? await store.findStatus?.(key) : undefined;
  const signal = (saved) => {
    if (onSignalChanged && saved && (!before || Boolean(before.completed) !== Boolean(saved.completed))) onSignalChanged();
  };

  let row = await store.updateIfNotNewer(key, fields, ts);
  if (row) {
    signal(row);
    return { saved: true, stale: false, progress: row };
  }

  const existing = await store.find(key);
  if (existing) return { saved: false, stale: true, progress: existing };

  // No row yet. Do not create one for a click that lasted a few seconds.
  if (computed.positionSec < minSaveSec) return { saved: false, stale: false, progress: null };

  try {
    row = await store.create({ user, ...key, ...fields });
    signal(row);
    return { saved: true, stale: false, progress: row };
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    // Two devices saved for the first time at the same moment: one of them won the insert.
    row = await store.updateIfNotNewer(key, fields, ts);
    if (row) {
      signal(row);
      return { saved: true, stale: false, progress: row };
    }
    return { saved: false, stale: true, progress: await store.find(key) };
  }
};

export const getProgress = (profileId, contentType, contentId) =>
  PlaybackProgress.findOne({ profile: profileId, contentType, contentId });

// What the API returns for one row (no user ids, no session ids).
export const publicProgress = (row) =>
  row && {
    contentType: row.contentType,
    contentId: String(row.contentId),
    positionSec: row.positionSec,
    durationSec: row.durationSec,
    percent: row.percent,
    completed: row.completed,
    lastPlayedAt: row.lastPlayedAt,
    clientUpdatedAt: row.clientUpdatedAt,
  };

/*
| Unfinished titles of ONE profile, newest first. Rows whose movie was deleted/unpublished are
| skipped, and the profile's maturity limit is applied again (a Kids profile never gets a row above
| its cap, even if the movie's rating was edited after the row was created).
*/
export const listContinueWatching = async (profile, { limit = env.CONTINUE_WATCHING_LIMIT } = {}) => {
  const rows = await PlaybackProgress.find({
    profile: profile._id,
    contentType: "movie",
    completed: false,
    hidden: false,
    positionSec: { $gte: env.PROGRESS_MIN_SAVE_SEC },
  })
    .sort({ lastPlayedAt: -1 })
    .limit(limit)
    .lean();

  if (!rows.length) return [];

  const movies = await Movie.find({
    _id: { $in: rows.map((row) => row.contentId) },
    isPublished: true,
  })
    .select("-videoUrl") // the file path is never sent to browsers
    .lean();
  const byId = new Map(movies.map((movie) => [String(movie._id), movie]));

  return rows
    .map((row) => ({ row, movie: byId.get(String(row.contentId)) }))
    .filter(({ movie }) => movie && canProfileWatch(profile, movie.maturityRating))
    .map(({ row, movie }) => ({ movie, progress: publicProgress(row) }));
};

export const hideFromContinueWatching = (profileId, contentType, contentId) =>
  PlaybackProgress.updateOne({ profile: profileId, contentType, contentId }, { $set: { hidden: true } });

// For Task 1 (recommendations): what this profile has started and finished.
// `inProgress` and `completed` keep their Task 2 shape; `rows` adds lastPlayedAt, which the taste
// profile needs for recency decay. Hidden rows are included on purpose: "removed from Continue
// Watching" does not mean "not started".
export const getWatchSignals = async (profileId) => {
  const rows = await PlaybackProgress.find({ profile: profileId, contentType: "movie" })
    .select("contentId percent completed lastPlayedAt")
    .lean();
  return {
    inProgress: rows
      .filter((row) => !row.completed)
      .map((row) => ({ contentId: String(row.contentId), percent: row.percent })),
    completed: rows.filter((row) => row.completed).map((row) => String(row.contentId)),
    rows: rows.map((row) => ({
      contentId: String(row.contentId),
      status: row.completed ? "completed" : "in_progress",
      percent: row.percent,
      lastPlayedAt: row.lastPlayedAt,
    })),
  };
};

/*
|--------------------------------------------------------------------------
| Task 5 additions (series). Existing exports above are unchanged.
| Functions that read take their models as an argument so tests can pass fakes.
|--------------------------------------------------------------------------
*/

// Where playback should start: 0 for no row or a finished episode, else the saved position, but never
// closer than RESUME_END_GUARD_SEC to the end (a resume one second before the credits just replays them).
export const resumePositionFor = (row) => {
  if (!row || row.completed) return 0;
  const latestStart = Math.max(0, row.durationSec - RESUME_END_GUARD_SEC);
  return Math.max(0, Math.min(row.positionSec, latestStart));
};

// Progress of many episodes in ONE query: Map(episodeId string -> { positionSec, durationSec, percent, completed }).
export const getProgressMap = async ({ PlaybackProgress }, profileId, episodeIds) => {
  const map = new Map();
  if (!episodeIds.length) return map;
  const rows = await PlaybackProgress.find({ profile: profileId, contentType: "episode", contentId: { $in: episodeIds } }).lean();
  for (const row of rows) {
    map.set(String(row.contentId), {
      positionSec: row.positionSec,
      durationSec: row.durationSec,
      percent: row.percent,
      completed: Boolean(row.completed),
    });
  }
  return map;
};

/*
| Data for the Series Details Play / Resume button, for ONE profile.
|   { episode, positionSec, isNext: false, hasProgress: true }   unfinished episode: resume it
|   { episode, positionSec: 0, isNext: true,  hasProgress: true } finished: the NEXT episode
|   { episode: first, positionSec: 0, finished: true, hasProgress: true }  finished the last episode ("Watch again")
|   { episode: first, positionSec: 0, hasProgress: false }       never watched
|   null                                                         the series has no visible episode
| Hidden rows still count here: "removed from Continue Watching" does not mean "never watched".
*/
export const getSeriesResume = async (models, profile, seriesId, now = new Date()) => {
  const rows = await models.PlaybackProgress.find({ profile: profile._id ?? profile, series: seriesId, contentType: "episode" })
    .sort({ lastPlayedAt: -1 })
    .limit(20)
    .lean();

  for (const row of rows) {
    const chain = await loadVisibleEpisode(models, row.contentId, now);
    if (!chain) continue;
    if (!row.completed) {
      return { episode: toEpisodeSummary(chain.episode), positionSec: resumePositionFor(row), isNext: false, hasProgress: true };
    }
    const next = await resolveNextEpisode(models, chain.episode, now);
    if (next) return { episode: next, positionSec: 0, isNext: true, hasProgress: true };
    const first = await resolveFirstEpisode(models, seriesId, now);
    return first && { episode: first, positionSec: 0, finished: true, hasProgress: true };
  }

  const first = await resolveFirstEpisode(models, seriesId, now);
  return first && { episode: first, positionSec: 0, hasProgress: false };
};

// "Remove from Continue Watching" for a whole series: hides every episode row of it for this profile.
// Any later progress write sets hidden:false on THAT row only (Task 2's rule), so the series comes back.
export const hideSeries = ({ PlaybackProgress }, profileId, seriesId) =>
  PlaybackProgress.updateMany({ profile: profileId, series: seriesId, contentType: "episode" }, { $set: { hidden: true } });

// Delete cascades (S10): progress rows and view events of removed episodes, for EVERY profile.
export const purgeForEpisodes = async ({ PlaybackProgress, ViewEvent }, episodeIds) => {
  if (!episodeIds.length) return { progress: 0, views: 0 };
  const filter = { contentType: "episode", contentId: { $in: episodeIds } };
  const [progress, views] = await Promise.all([PlaybackProgress.deleteMany(filter), ViewEvent.deleteMany(filter)]);
  return { progress: progress?.deletedCount ?? 0, views: views?.deletedCount ?? 0 };
};

/*
| Series-level signals for the recommendation engine (Task 1 reads movie signals from getWatchSignals,
| which is left untouched on purpose: its ids are movie ids). Episode rows are folded into one entry per
| series: `inProgress` carries the best percent, `completed` lists a series only when its LAST visible
| episode is completed. Same shape as getWatchSignals plus contentType on `rows`.
*/
export const getSeriesWatchSignals = async ({ PlaybackProgress, Episode }, profileId) => {
  const rows = await PlaybackProgress.find({ profile: profileId, contentType: "episode" })
    .select("series contentId percent completed lastPlayedAt")
    .lean();
  const bySeries = new Map();
  for (const row of rows) {
    if (!row.series) continue;
    const key = String(row.series);
    const entry = bySeries.get(key) ?? { best: 0, last: null, completedIds: new Set() };
    entry.best = Math.max(entry.best, row.percent ?? 0);
    if (!entry.last || new Date(row.lastPlayedAt) > new Date(entry.last)) entry.last = row.lastPlayedAt;
    if (row.completed) entry.completedIds.add(String(row.contentId));
    bySeries.set(key, entry);
  }

  const result = { inProgress: [], completed: [], rows: [] };
  for (const [seriesId, entry] of bySeries) {
    const lastEpisodes = await Episode.find({ series: seriesId, isPublished: true })
      .sort({ seasonNumber: -1, episodeNumber: -1 })
      .limit(1)
      .select("_id")
      .lean();
    const finished = lastEpisodes.length > 0 && entry.completedIds.has(String(lastEpisodes[0]._id));
    if (finished) result.completed.push(seriesId);
    else result.inProgress.push({ contentId: seriesId, percent: entry.best });
    result.rows.push({
      contentId: seriesId,
      contentType: "series",
      status: finished ? "completed" : "in_progress",
      percent: entry.best,
      lastPlayedAt: entry.last,
    });
  }
  return result;
};
