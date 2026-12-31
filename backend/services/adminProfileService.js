// Admin control over profiles. Never exposes watch history or watchlist contents (D9).
import Profile from "../models/Profile.js";
import User from "../models/User.js";
import HttpError from "../utils/HttpError.js";
import { MATURITY_LEVELS } from "../config/constants.js";
import { parseListQuery, buildListResponse } from "../utils/listQuery.js";
import { profileAdminView } from "../utils/serializers/admin.js";
import { assertCanActOn } from "./adminUserService.js";
import { auditService } from "./auditService.js";
import { invalidation as recInvalidation } from "./recommendation/index.js";

export const PROFILE_LIMIT = 5; // same limit as profile.controller.js
export const LIST_SPEC = Object.freeze({
  sortable: ["createdAt", "name"],
  defaultSort: "createdAt:desc",
  searchFields: ["name"],
  filters: { user: "id", isKids: "bool", isActive: "bool" },
});

const invalid = (field, message) => new HttpError(400, message, "VALIDATION_ERROR", { fields: { [field]: message } });

export const createAdminProfileService = ({ profiles = Profile, users = User, audit = auditService, invalidation = recInvalidation } = {}) => {
  const load = async (actor, profileId) => {
    const profile = await profiles.findById(profileId);
    if (!profile) throw new HttpError(404, "Profile not found", "NOT_FOUND");
    const owner = await users.findById(profile.user);
    if (owner) assertCanActOn(actor, owner, { allowSelf: true });
    return profile;
  };

  const assertNameFree = async (profile, name) => {
    const clash = await profiles.findOne({ user: profile.user, name, isActive: true, _id: { $ne: profile._id } });
    if (clash) throw new HttpError(409, "A profile with this name already exists", "CONFLICT", { fields: { name: "Already used" } });
  };

  const list = async (query) => {
    const { filter, sort, skip, limit, page } = parseListQuery(query, LIST_SPEC);
    const [rows, total] = await Promise.all([profiles.find(filter).sort(sort).skip(skip).limit(limit).lean(), profiles.countDocuments(filter)]);
    return buildListResponse(rows.map(profileAdminView), total, page, limit);
  };

  const update = async (actor, profileId, { name, maturityLevel, isKids } = {}) => {
    const profile = await load(actor, profileId);
    const before = { name: profile.name, maturityLevel: profile.maturityLevel, isKids: profile.isKids };
    if (name !== undefined) {
      const clean = String(name).trim();
      if (!clean || clean.length > 30) throw invalid("name", "Name must be 1 to 30 characters");
      await assertNameFree(profile, clean);
      profile.name = clean;
    }
    if (maturityLevel !== undefined) {
      if (!MATURITY_LEVELS.includes(maturityLevel)) throw invalid("maturityLevel", "Unknown maturity level");
      profile.maturityLevel = maturityLevel;
    }
    if (isKids !== undefined) {
      if (typeof isKids !== "boolean") throw invalid("isKids", "isKids must be true or false");
      profile.isKids = isKids;
    }
    if (profile.isKids) profile.maturityLevel = "7+"; // same rule as the user route
    await profile.save();
    if (before.isKids !== profile.isKids || before.maturityLevel !== profile.maturityLevel) invalidation.onProfileChanged(profile._id);
    await audit.record({
      actor, action: "profile.update", targetType: "profile", targetId: profile._id, targetLabel: profile.name,
      meta: { from: before, to: { name: profile.name, maturityLevel: profile.maturityLevel, isKids: profile.isKids } },
    });
    return profileAdminView(profile);
  };

  const setActive = async (actor, profileId, isActive) => {
    const profile = await load(actor, profileId);
    if (profile.isActive === isActive) return profileAdminView(profile);
    if (isActive) {
      if ((await profiles.countDocuments({ user: profile.user, isActive: true })) >= PROFILE_LIMIT) {
        throw new HttpError(409, `This account already has ${PROFILE_LIMIT} profiles`, "CONFLICT");
      }
      await assertNameFree(profile, profile.name);
    } else if ((await profiles.countDocuments({ user: profile.user, isActive: true })) <= 1) {
      throw new HttpError(409, "This is the account's only profile", "CONFLICT");
    }
    profile.isActive = isActive;
    await profile.save();
    invalidation.onProfileChanged(profile._id);
    await audit.record({ actor, action: isActive ? "profile.enable" : "profile.disable", targetType: "profile", targetId: profile._id, targetLabel: profile.name });
    return profileAdminView(profile);
  };

  return { list, update, setActive };
};

export const adminProfileService = createAdminProfileService();
