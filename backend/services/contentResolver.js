import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import HttpError from "../utils/HttpError.js";
import { PLAYABLE_CONTENT_TYPES } from "../config/constants.js";
import { loadVisibleEpisode } from "./visibilityService.js";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

// What the HTTP layer accepts (PLAYABLE_CONTENT_TYPES): movie and episode. "series" has no video and no position,
// so it is refused here (progress PUT, stream token, views).
export const assertPlayableType = (contentType) => {
  if (!PLAYABLE_CONTENT_TYPES.includes(contentType)) {
    throw new HttpError(400, `Unsupported content type: ${String(contentType)}`, "UNSUPPORTED_CONTENT_TYPE");
  }
};

// What getPlayable itself can resolve.
const RESOLVABLE = Object.freeze(["movie", "episode"]);

// The ONE place that turns (contentType, id) into something playable.
// Returns { contentType, contentId, title, videoUrl, maturityRating } and, for episodes, also
// { seriesId, seasonNumber, episodeNumber } (maturityRating comes from the SERIES, decision S5).
// Anything not visible (unpublished, future date, missing, deleted parent) is a 404, same as an unpublished movie.
// `allowUnpublished` is for admin previews only: it skips the visibility rule, never the existence check.
export const getPlayable = async (
  contentType,
  contentId,
  { allowUnpublished = false, models = { Movie, Series, Season, Episode }, now = new Date() } = {},
) => {
  if (!RESOLVABLE.includes(contentType)) {
    throw new HttpError(400, `Unsupported content type: ${String(contentType)}`, "UNSUPPORTED_CONTENT_TYPE");
  }
  if (typeof contentId !== "string" || !OBJECT_ID.test(contentId)) {
    throw new HttpError(400, "Invalid content id", "VALIDATION_ERROR");
  }

  if (contentType === "episode") {
    let chain;
    if (allowUnpublished) {
      const episode = await models.Episode.findById(contentId).lean();
      const series = episode && (await models.Series.findById(episode.series).lean());
      chain = episode && series ? { episode, series } : null;
    } else {
      chain = await loadVisibleEpisode(models, contentId, now);
    }
    if (!chain) throw new HttpError(404, "Episode not found", "NOT_FOUND");
    return {
      contentType,
      contentId: String(chain.episode._id),
      title: chain.episode.title,
      videoUrl: chain.episode.videoUrl,
      maturityRating: chain.series.maturityRating,
      seriesId: String(chain.series._id),
      seasonNumber: chain.episode.seasonNumber,
      episodeNumber: chain.episode.episodeNumber,
    };
  }

  const filter = { _id: contentId };
  if (!allowUnpublished) filter.isPublished = true;

  const movie = await models.Movie.findOne(filter).select("title videoUrl maturityRating").lean();
  if (!movie) throw new HttpError(404, "Movie not found", "NOT_FOUND");

  return {
    contentType,
    contentId: String(movie._id),
    title: movie.title,
    videoUrl: movie.videoUrl,
    maturityRating: movie.maturityRating,
  };
};
