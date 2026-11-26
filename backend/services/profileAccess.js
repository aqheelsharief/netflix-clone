import mongoose from "mongoose";
import Profile from "../models/Profile.js";
import HttpError from "../utils/HttpError.js";

// Returns the profile ONLY if it belongs to the logged-in user, otherwise 404 "Profile not found"
// (same answer for "does not exist" and "is somebody else's", so ids cannot be probed).
export const requireOwnedProfile = async (profileId, userId) => {
  if (typeof profileId !== "string" || !profileId) {
    throw new HttpError(400, "profileId is required", "VALIDATION_ERROR");
  }
  if (!mongoose.Types.ObjectId.isValid(profileId) || profileId.length !== 24) {
    throw new HttpError(404, "Profile not found", "NOT_FOUND");
  }

  const profile = await Profile.findOne({ _id: profileId, user: userId, isActive: true });
  if (!profile) throw new HttpError(404, "Profile not found", "NOT_FOUND");
  return profile;
};
