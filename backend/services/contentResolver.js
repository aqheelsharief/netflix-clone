import Movie from "../models/Movie.js";
import HttpError from "../utils/HttpError.js";
import { PLAYABLE_CONTENT_TYPES } from "../config/constants.js";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export const assertPlayableType = (contentType) => {
  if (!PLAYABLE_CONTENT_TYPES.includes(contentType)) {
    throw new HttpError(400, `Unsupported content type: ${String(contentType)}`, "UNSUPPORTED_CONTENT_TYPE");
  }
};

// The ONE place that turns (contentType, id) into something playable.
// Task 5 adds an "episode" branch here (file from the episode, rating from its series)
// and nothing else in the streaming code has to change.
// Returns { contentType, contentId, title, videoUrl, maturityRating }.
export const getPlayable = async (contentType, contentId, { allowUnpublished = false } = {}) => {
  assertPlayableType(contentType);
  if (typeof contentId !== "string" || !OBJECT_ID.test(contentId)) {
    throw new HttpError(400, "Invalid content id", "VALIDATION_ERROR");
  }

  const filter = { _id: contentId };
  if (!allowUnpublished) filter.isPublished = true;

  const movie = await Movie.findOne(filter).select("title videoUrl maturityRating").lean();
  if (!movie) throw new HttpError(404, "Movie not found", "NOT_FOUND");

  return {
    contentType,
    contentId: String(movie._id),
    title: movie.title,
    videoUrl: movie.videoUrl,
    maturityRating: movie.maturityRating,
  };
};
