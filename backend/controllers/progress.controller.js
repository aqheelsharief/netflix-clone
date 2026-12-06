import { z } from "zod";
import HttpError from "../utils/HttpError.js";
import { requireOwnedProfile } from "../services/profileAccess.js";
import { assertPlayableType, getPlayable } from "../services/contentResolver.js";
import { canProfileWatch } from "../utils/maturity.js";
import {
  getProgress,
  hideFromContinueWatching,
  hideSeries,
  mongoProgressStore,
  publicProgress,
  saveProgress,
} from "../services/progressService.js";
import { invalidation } from "../services/recommendation/index.js";
import { buildContinueWatching } from "../services/continueWatchingService.js";
import { defaultModels } from "../services/seriesCleanupService.js";
import Movie from "../models/Movie.js";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export const saveSchema = z.object({
  profileId: z.string(),
  contentType: z.string().default("movie"),
  contentId: z.string().regex(OBJECT_ID, "contentId is not valid"),
  positionSec: z.number("positionSec must be a number"),
  durationSec: z.number("durationSec must be a number"),
  // ms since epoch or an ISO date string; missing = "now"
  clientTs: z.union([z.number(), z.string()]).optional(),
});

/*
|--------------------------------------------------------------------------
| PUT /api/progress        also the "heartbeat" while a movie plays
|--------------------------------------------------------------------------
*/
export const putProgress = async (req, res) => {
  const { profileId, contentType, contentId, positionSec, durationSec, clientTs } = req.body;
  assertPlayableType(contentType);

  const profile = await requireOwnedProfile(profileId, req.user._id);

  // The title must exist (nobody can create rows for random ids) and be allowed for this profile
  // (a Kids profile cannot create progress for an 18+ title).
  const content = await getPlayable(contentType, contentId);
  if (!canProfileWatch(profile, content.maturityRating)) {
    throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
  }

  const result = await saveProgress(mongoProgressStore, {
    user: req.user._id,
    profile: profile._id,
    contentType,
    contentId,
    positionSec,
    durationSec,
    clientTs,
    sessionId: req.session?._id ?? null,
    // Episodes: the SERIES id is resolved on the server from the episode, never taken from the client.
    ...(contentType === "episode" ? { series: content.seriesId } : {}),
  }, { onSignalChanged: () => invalidation.onProgressSignalChanged(profile._id) });

  res.status(200).json({
    success: true,
    saved: result.saved,
    // true = another device saved LATER than this request; nothing was changed.
    stale: result.stale,
    progress: publicProgress(result.progress),
  });
};

/*
|--------------------------------------------------------------------------
| GET /api/progress/:contentId?profileId=...&contentType=movie
|--------------------------------------------------------------------------
*/
export const getOneProgress = async (req, res) => {
  const contentType = typeof req.query.contentType === "string" ? req.query.contentType : "movie";
  assertPlayableType(contentType);

  const profile = await requireOwnedProfile(req.query.profileId, req.user._id);
  const row = await getProgress(profile._id, contentType, req.params.contentId);

  res.status(200).json({ success: true, progress: publicProgress(row) ?? null });
};

/*
|--------------------------------------------------------------------------
| GET /api/continue-watching?profileId=...
|--------------------------------------------------------------------------
*/
export const getContinueWatching = async (req, res) => {
  const profile = await requireOwnedProfile(req.query.profileId, req.user._id);
  const items = await buildContinueWatching({ ...defaultModels, Movie }, profile);

  res.status(200).json({ success: true, items });
};

/*
|--------------------------------------------------------------------------
| DELETE /api/continue-watching/:contentId?profileId=...
|--------------------------------------------------------------------------
| "Remove from row": hides it until the profile watches it again.
*/
export const removeFromContinueWatching = async (req, res) => {
  const contentType = typeof req.query.contentType === "string" ? req.query.contentType : "movie";
  const profile = await requireOwnedProfile(req.query.profileId, req.user._id);

  if (contentType === "series") {
    // hides every episode row of that series for THIS profile; watching again brings it back (Task 2's rule)
    await hideSeries(defaultModels, profile._id, req.params.contentId);
  } else {
    assertPlayableType(contentType);
    await hideFromContinueWatching(profile._id, contentType, req.params.contentId);
  }

  res.status(200).json({ success: true });
};
