/*
| Quality = choosing among pre-made files. Nothing is transcoded.
|
| Content (movie or episode) may carry renditions: [{ quality, filename }], quality in QUALITY_LADDER.
| Content without renditions (legacy uploads) plays its single file and its cap cannot be enforced
| (quality null, logged as quality_cap_unenforceable).
|
| D25: if every rendition is above the plan cap (only 1080 uploaded, user on Basic) we serve the LOWEST one and
| log quality_cap_exceeded, rather than refusing to play.
*/
import HttpError from "../utils/HttpError.js";
import { QUALITY_LADDER } from "../config/constants.js";
import { videoUrlFor } from "../config/paths.js";

// Filenames come from the database (written by the Task 6 admin upload, which validates them too). Re-checked
// here so a bad stored value can never become a path: no slash, no "..", must be a plain *.mp4 name.
export const RENDITION_FILENAME = /^[A-Za-z0-9._-]+\.mp4$/;
export const isSafeRenditionFilename = (name) => typeof name === "string" && RENDITION_FILENAME.test(name) && !name.includes("..");

const validRenditions = (content) =>
  (Array.isArray(content?.renditions) ? content.renditions : [])
    .filter((r) => QUALITY_LADDER.includes(r?.quality) && isSafeRenditionFilename(r?.filename))
    .sort((a, b) => a.quality - b.quality);

// Renditions at or below the plan cap, ascending.
export const availableQualities = (content, planMaxQuality) =>
  validRenditions(content)
    .filter((r) => r.quality <= planMaxQuality)
    .map((r) => r.quality);

export const chooseRendition = ({ content, requestedQuality = null, planMaxQuality, log = console }) => {
  if (requestedQuality !== null && requestedQuality !== undefined) {
    if (!QUALITY_LADDER.includes(requestedQuality)) throw new HttpError(400, "Unknown quality", "VALIDATION_ERROR");
    // The UI only offers allowed values, so reaching this means a tampered request.
    if (requestedQuality > planMaxQuality) throw new HttpError(403, "Your plan does not include this quality", "QUALITY_NOT_ALLOWED");
  }

  const all = validRenditions(content);
  if (all.length === 0) {
    log.warn(`[quality] quality_cap_unenforceable content=${content?.contentId}`);
    return { quality: null, videoUrl: content.videoUrl, availableQualities: [], legacy: true };
  }

  const allowed = all.filter((r) => r.quality <= planMaxQuality);
  if (allowed.length === 0) {
    const lowest = all[0];
    log.warn(`[quality] quality_cap_exceeded content=${content.contentId} cap=${planMaxQuality} serving=${lowest.quality}`);
    return { quality: lowest.quality, videoUrl: videoUrlFor(lowest.filename), availableQualities: [lowest.quality], legacy: false };
  }

  let pick = allowed[allowed.length - 1]; // no request: the best the plan allows
  if (requestedQuality !== null && requestedQuality !== undefined) {
    // Nearest lower one the content has; if none is lower, the lowest allowed.
    pick = [...allowed].reverse().find((r) => r.quality <= requestedQuality) ?? allowed[0];
  }
  return {
    quality: pick.quality,
    videoUrl: videoUrlFor(pick.filename),
    availableQualities: allowed.map((r) => r.quality),
    legacy: false,
  };
};

// The file for a token's q claim (never from the query string). Used by the file route (doc 3).
export const renditionFileFor = ({ content, quality }) => {
  if (quality === null || quality === undefined) return content.videoUrl;
  const found = validRenditions(content).find((r) => r.quality === quality);
  return found ? videoUrlFor(found.filename) : null;
};

// contentResolver.getPlayable stays exactly as it was; renditions are read here so its return shape never changes.
export const createRenditionLoader =
  ({ Movie, Episode }) =>
  async (contentType, contentId) => {
    const Model = contentType === "episode" ? Episode : Movie;
    const row = await Model.findById(contentId).select("renditions").lean();
    return row?.renditions ?? [];
  };
