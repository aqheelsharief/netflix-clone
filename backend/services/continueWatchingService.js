import { env } from "../config/env.js";
import { canProfileWatch } from "../utils/maturity.js";
import { isVisible } from "./visibilityService.js";
import { resolveNextEpisode } from "./episodeNavService.js";
import { resumePositionFor } from "./progressService.js";

/*
| Continue Watching row (S18): movies AND series in one list, newest first, for ONE profile.
|
| Movies: exactly Task 2's rule (unfinished, not hidden, at least PROGRESS_MIN_SAVE_SEC in, published,
| allowed for the profile). The item keeps Task 2's { movie, progress } and gains kind + the common card fields.
|
| Series: ONE card per series. The newest episode row decides:
|   unfinished            -> that episode at its saved position (resumePositionFor)
|   finished              -> the NEXT visible episode at 0 (isNext: true); no next episode -> the series leaves the row
|   newest row is hidden  -> the series is skipped (hiding a series hides all its rows)
| Rows whose episode chain is no longer visible (deleted, unpublished, future date) fall back to the next older
| row of that series. A series above the profile's maturity ceiling never appears.
| Completed episode rows ARE read (that is how "next episode" cards appear), bounded by a 60-row window.
|
| Reads use only find({ _id: { $in } }) and findById-free queries, so fakes stay simple. At most 6 queries
| per call plus one next-episode query per finished series. No caching.
*/

const EPISODE_ROW_WINDOW = 60;

const cardProgress = (row) => ({
  positionSec: row.positionSec,
  durationSec: row.durationSec,
  percent: row.percent,
  lastPlayedAt: row.lastPlayedAt,
});

const ts = (value) => new Date(value).getTime();

export const buildContinueWatching = async (
  { PlaybackProgress, Movie, Series, Season, Episode },
  profile,
  { limit = env.CONTINUE_WATCHING_LIMIT, now = new Date() } = {},
) => {
  const profileId = profile._id;
  const models = { Series, Season, Episode };
  const entries = []; // { at: Date, tie: string, item }

  // ---- movies (Task 2's query and filters) ----
  const movieRows = await PlaybackProgress.find({
    profile: profileId,
    contentType: "movie",
    completed: false,
    hidden: false,
    positionSec: { $gte: env.PROGRESS_MIN_SAVE_SEC },
  })
    .sort({ lastPlayedAt: -1 })
    .limit(limit)
    .lean();

  if (movieRows.length) {
    const movies = await Movie.find({ _id: { $in: movieRows.map((row) => row.contentId) }, isPublished: true })
      .select("-videoUrl") // the file path is never sent to browsers
      .lean();
    const byId = new Map(movies.filter((m) => m.isPublished !== false).map((movie) => [String(movie._id), movie]));
    for (const row of movieRows) {
      const movie = byId.get(String(row.contentId));
      if (!movie || !canProfileWatch(profile, movie.maturityRating)) continue;
      entries.push({
        at: row.lastPlayedAt,
        tie: String(movie._id),
        item: {
          kind: "movie",
          id: String(movie._id),
          title: movie.title,
          poster: movie.poster,
          backdrop: movie.backdrop,
          maturityRating: movie.maturityRating,
          movie, // Task 2 shape, still here for the existing movie row
          progress: cardProgress(row),
        },
      });
    }
  }

  // ---- series ----
  const episodeRows = await PlaybackProgress.find({ profile: profileId, contentType: "episode" })
    .sort({ lastPlayedAt: -1 })
    .limit(EPISODE_ROW_WINDOW)
    .lean();

  if (episodeRows.length) {
    const [episodes, seriesDocs] = await Promise.all([
      Episode.find({ _id: { $in: episodeRows.map((row) => row.contentId) } }).lean(),
      Series.find({ _id: { $in: [...new Set(episodeRows.map((row) => String(row.series)))] } }).lean(),
    ]);
    const seasons = await Season.find({ _id: { $in: [...new Set(episodes.map((e) => String(e.season)))] } }).lean();
    const episodeById = new Map(episodes.map((e) => [String(e._id), e]));
    const seasonById = new Map(seasons.map((s) => [String(s._id), s]));
    const seriesById = new Map(seriesDocs.map((s) => [String(s._id), s]));

    const seen = new Set();
    for (const row of episodeRows) { // newest first
      const seriesKey = String(row.series);
      if (seen.has(seriesKey)) continue;
      const episode = episodeById.get(String(row.contentId));
      const series = seriesById.get(seriesKey);
      const season = episode && seasonById.get(String(episode.season));
      if (!isVisible(episode, season, series, now)) continue; // try this series' next older row
      seen.add(seriesKey);

      if (row.hidden) continue; // the newest visible row is hidden: the series is skipped
      if (!canProfileWatch(profile, series.maturityRating)) continue;

      let target = episode;
      let positionSec = resumePositionFor(row);
      let isNext = false;
      let durationSec = row.durationSec;
      let percent = row.percent;
      if (row.completed) {
        const next = await resolveNextEpisode(models, episode, now);
        if (!next) continue; // finished the last episode: the series leaves the row
        target = { _id: next.id, seasonNumber: next.seasonNumber, episodeNumber: next.episodeNumber, title: next.title, thumbnail: next.thumbnail, durationSec: next.durationSec };
        positionSec = 0;
        isNext = true;
        durationSec = next.durationSec;
        percent = 0;
      }

      entries.push({
        at: row.lastPlayedAt,
        tie: String(series._id),
        item: {
          kind: "series",
          id: String(series._id),
          title: series.title,
          poster: series.poster,
          backdrop: series.backdrop,
          maturityRating: series.maturityRating,
          progress: { positionSec, durationSec, percent, lastPlayedAt: row.lastPlayedAt },
          resume: {
            episodeId: String(target._id),
            seasonNumber: target.seasonNumber,
            episodeNumber: target.episodeNumber,
            episodeTitle: target.title,
            thumbnail: target.thumbnail,
            positionSec,
            isNext,
          },
        },
      });
    }
  }

  return entries
    .sort((a, b) => ts(b.at) - ts(a.at) || a.tie.localeCompare(b.tie))
    .slice(0, limit)
    .map((entry) => entry.item);
};
