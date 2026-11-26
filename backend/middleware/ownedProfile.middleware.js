import { requireOwnedProfile } from "../services/profileAccess.js";
import HttpError from "../utils/HttpError.js";

// Use AFTER protect. Reads ?profileId=, proves the profile belongs to the logged-in user and puts the
// (fresh, never cached) profile on req.profile. Controllers and services read ONLY req.profile,
// because Kids safety depends on it.
//   missing / not a single string -> 400 VALIDATION_ERROR
//   malformed, unknown or someone else's -> 404 NOT_FOUND (same answer, ids cannot be probed)
export const withOwnedProfile = async (req, res, next) => {
  const raw = req.query.profileId;
  if (typeof raw !== "string" || !raw) {
    throw new HttpError(400, "Profile is required", "VALIDATION_ERROR");
  }
  req.profile = await requireOwnedProfile(raw, req.user._id);
  next();
};

export default withOwnedProfile;
