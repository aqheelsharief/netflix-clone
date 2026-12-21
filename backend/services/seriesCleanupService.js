import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import ViewEvent from "../models/ViewEvent.js";
import Watchlist from "../models/Watchlist.js";
import Feedback from "../models/Feedback.js";
import HttpError from "../utils/HttpError.js";
import { resolveUploadPath, unlinkAll } from "../utils/safeUnlink.js";
import { purgeForEpisodes } from "./progressService.js";

/*
| Every delete of series / season / episode goes through here (doc 4: five ordering rules).
|   1. collect the file paths BEFORE touching the database (afterwards they cannot be found),
|   2. purge progress, then delete rows (episodes, seasons, series),
|   3. only then delete files. A crash in between leaves an orphan FILE, never a row pointing at nothing.
|   4. file problems are counted, never thrown.
| There are no counters to fix afterwards: counts are computed on read (S8), so they cannot drift.
*/

export const defaultModels = { Series, Season, Episode, PlaybackProgress, ViewEvent, Watchlist, Feedback };

// Every file an episode owns. Task 4 extends THIS function (renditions) and nothing else here.
export const episodeFilePaths = (episode) => [resolveUploadPath(episode.videoUrl)].filter(Boolean);

const filesOf = (episodes) => episodes.flatMap(episodeFilePaths);
const reportFiles = (result) => {
  if (result.failed) console.warn(`[series-admin] ${result.failed} file(s) not removed, sweep later: ${result.failedPaths.length}`);
  return { files: result.removed, filesFailed: result.failed };
};

export const deleteEpisode = async (episode, { models = defaultModels, unlinkOptions } = {}) => {
  const paths = episodeFilePaths(episode);
  await purgeForEpisodes(models, [episode._id]);
  await models.Episode.deleteMany({ _id: episode._id });
  return { deleted: reportFiles(await unlinkAll(paths, unlinkOptions)) };
};

export const deleteSeason = async (season, { cascade = false, models = defaultModels, unlinkOptions } = {}) => {
  const episodes = await models.Episode.find({ season: season._id }).select("_id videoUrl").lean();
  if (episodes.length && !cascade) {
    throw new HttpError(409, "This season has episodes. Confirm to delete it with all of them.", "HAS_CHILDREN", { episodes: episodes.length });
  }
  const paths = filesOf(episodes);
  await purgeForEpisodes(models, episodes.map((episode) => episode._id));
  await models.Episode.deleteMany({ season: season._id });
  await models.Season.deleteMany({ _id: season._id });
  return { deleted: { episodes: episodes.length, ...reportFiles(await unlinkAll(paths, unlinkOptions)) } };
};

export const deleteSeries = async (series, { cascade = false, models = defaultModels, unlinkOptions } = {}) => {
  const seasons = await models.Season.countDocuments({ series: series._id });
  const episodes = seasons ? await models.Episode.find({ series: series._id }).select("_id videoUrl").lean() : [];
  if (seasons && !cascade) {
    throw new HttpError(409, "This series has seasons. Confirm to delete it with everything inside.", "HAS_CHILDREN", { seasons, episodes: episodes.length });
  }
  const paths = filesOf(episodes);
  await purgeForEpisodes(models, episodes.map((episode) => episode._id));
  await models.PlaybackProgress.deleteMany({ series: series._id }); // series-level rows
  await models.Watchlist.deleteMany({ series: series._id });
  await models.Feedback.deleteMany({ contentType: "series", contentId: series._id });
  await models.Episode.deleteMany({ series: series._id });
  await models.Season.deleteMany({ series: series._id });
  await models.Series.deleteMany({ _id: series._id });
  // ViewEvent rows stay (analytics, no user-visible effect), except those of the removed episodes (purgeForEpisodes)
  return { deleted: { seasons, episodes: episodes.length, ...reportFiles(await unlinkAll(paths, unlinkOptions)) } };
};
