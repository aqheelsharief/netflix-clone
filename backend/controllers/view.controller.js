import { z } from "zod";
import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import Episode from "../models/Episode.js";
import ViewEvent from "../models/ViewEvent.js";
import HttpError from "../utils/HttpError.js";
import { env } from "../config/env.js";
import { requireOwnedProfile } from "../services/profileAccess.js";
import { assertPlayableType, getPlayable } from "../services/contentResolver.js";
import { canProfileWatch } from "../utils/maturity.js";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export const viewSchema = z.object({
  profileId: z.string(),
  contentType: z.string().default("movie"),
  contentId: z.string().regex(OBJECT_ID, "contentId is not valid"),
});

/*
|--------------------------------------------------------------------------
| POST /api/views        called once when playback really starts
|--------------------------------------------------------------------------
| Replaces the old public "POST /movies/:id/views" (anyone could spam it).
| One ViewEvent per profile + title per VIEW_DEDUPE_MIN minutes, and Movie.views only
| goes up when a NEW event is written, so reloading the page does not inflate counts.
*/
export const recordView = async (req, res) => {
  const { profileId, contentType, contentId } = req.body;
  assertPlayableType(contentType);

  const profile = await requireOwnedProfile(profileId, req.user._id);
  const content = await getPlayable(contentType, contentId);
  if (!canProfileWatch(profile, content.maturityRating)) {
    throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
  }

  const now = new Date();
  const cutoff = new Date(now.getTime() - env.VIEW_DEDUPE_MIN * 60 * 1000);

  const recent = await ViewEvent.exists({
    profile: profile._id,
    contentType,
    contentId,
    at: { $gte: cutoff },
  });
  if (recent) return res.status(200).json({ success: true, counted: false });

  await ViewEvent.create({
    user: req.user._id,
    profile: profile._id,
    contentType,
    contentId,
    session: req.session?._id ?? null,
    at: now,
  });
  if (contentType === "episode") {
    // one atomic $inc each, no read-modify-write
    await Promise.all([
      Episode.updateOne({ _id: contentId }, { $inc: { views: 1 } }),
      Series.updateOne({ _id: content.seriesId }, { $inc: { views: 1 } }),
    ]);
  } else {
    await Movie.updateOne({ _id: contentId }, { $inc: { views: 1 } });
  }

  res.status(200).json({ success: true, counted: true });
};
