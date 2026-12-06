import mongoose from "mongoose";

import Watchlist from "../models/Watchlist.js";
import Profile from "../models/Profile.js";
import HttpError from "../utils/HttpError.js";
import { invalidation } from "../services/recommendation/index.js";
import { listWatchlist, loadWatchable, WATCHLIST_KINDS } from "../services/watchlistService.js";

/*
| Returns the profile only if it belongs to the logged-in user.
| (A malformed ID counts as "not found".)
*/
const getUserProfile = async (profileId, userId) => {
  if (
    typeof profileId !== "string" ||
    !mongoose.Types.ObjectId.isValid(profileId)
  ) {
    return null;
  }

  return Profile.findOne({
    _id: profileId,
    user: userId,
    isActive: true,
  });
};

const requireProfile = async (profileId, userId) => {
  if (!profileId) throw new HttpError(400, "profileId is required");

  const profile = await getUserProfile(profileId, userId);
  if (!profile) throw new HttpError(404, "Profile not found");

  return profile;
};

/*
|--------------------------------------------------------------------------
| GET WATCHLIST      GET /api/watchlist?profileId=...&kind=all|movie|series
|--------------------------------------------------------------------------
| `items` = mixed cards (each has `kind`), newest first. `watchlist` = the OLD movie-only response, kept
| while the old frontend exists. Unpublished / restricted entries are left out, not deleted.
*/
export const getWatchlist = async (req, res) => {
  const profile = await requireProfile(req.query.profileId, req.user._id);
  const kind = typeof req.query.kind === "string" ? req.query.kind : "all";
  if (!WATCHLIST_KINDS.includes(kind)) throw new HttpError(400, "kind must be all, movie or series", "VALIDATION_ERROR");

  const { items, legacy } = await listWatchlist(profile, { kind });
  res.status(200).json({ success: true, items, watchlist: legacy });
};

/*
|--------------------------------------------------------------------------
| ADD TO WATCHLIST   POST /api/watchlist/:id   body: { profileId, kind?: "movie" | "series" }
|--------------------------------------------------------------------------
| kind defaults to "movie", so the old frontend keeps working. A duplicate is 409 for both kinds.
*/
export const addToWatchlist = async (req, res) => {
  const { profileId, kind } = req.body;
  const id = req.params.movieId;

  const profile = await requireProfile(profileId, req.user._id);
  await loadWatchable(kind, id, profile);

  const target = kind === "series" ? { series: id } : { movie: id };
  const existing = await Watchlist.findOne({ profile: profileId, ...target });
  if (existing) {
    return res.status(409).json({
      success: false,
      message: kind === "series" ? "Series already exists in watchlist" : "Movie already exists in watchlist",
      code: "CONFLICT",
      watchlistItem: existing,
    });
  }

  // If two requests race, the partial unique index rejects the second (error 11000 -> 409).
  const watchlistItem = await Watchlist.create({ profile: profileId, ...target });
  invalidation.onWatchlistChanged(profileId);

  if (kind === "series") {
    return res.status(201).json({ success: true, message: "Series added to watchlist", watchlistItem: { _id: watchlistItem._id, kind, series: id, addedAt: watchlistItem.addedAt } });
  }
  await watchlistItem.populate({ path: "movie", select: "-videoUrl" });
  res.status(201).json({ success: true, message: "Movie added to watchlist", watchlistItem });
};

/*
|--------------------------------------------------------------------------
| REMOVE FROM WATCHLIST
| DELETE /api/watchlist/:id?profileId=...&kind=movie|series
| (a JSON body { profileId } is still accepted for the old frontend code)
|--------------------------------------------------------------------------
*/
export const removeFromWatchlist = async (req, res) => {
  const profileId = req.query.profileId ?? req.body?.profileId;
  const kind = (typeof req.query.kind === "string" ? req.query.kind : req.body?.kind) ?? "movie";
  if (kind !== "movie" && kind !== "series") throw new HttpError(400, "kind must be movie or series", "VALIDATION_ERROR");

  await requireProfile(profileId, req.user._id);

  const deleted = await Watchlist.findOneAndDelete({
    profile: profileId,
    ...(kind === "series" ? { series: req.params.movieId } : { movie: req.params.movieId }),
  });
  if (!deleted) throw new HttpError(404, kind === "series" ? "Series is not in watchlist" : "Movie is not in watchlist", "NOT_FOUND");

  invalidation.onWatchlistChanged(profileId);

  res.status(200).json({ success: true, message: kind === "series" ? "Series removed from watchlist" : "Movie removed from watchlist" });
};
