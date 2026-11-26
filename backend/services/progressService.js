import PlaybackProgress from "../models/PlaybackProgress.js";
import Movie from "../models/Movie.js";
import { env } from "../config/env.js";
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
  { user, profile, contentType, contentId, positionSec, durationSec, clientTs, sessionId = null },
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
