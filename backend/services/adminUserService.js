// Admin rules for user accounts. No delete exists: deactivation is the removal path (D8).
import bcrypt from "bcrypt";
import User from "../models/User.js";
import Profile from "../models/Profile.js";
import Subscription from "../models/Subscription.js";
import LoginAttempt from "../models/LoginAttempt.js";
import HttpError from "../utils/HttpError.js";
import { ROLES, ROLE_LIST, PLAN_CODES } from "../config/constants.js";
import { can, outranks } from "../config/permissions.js";
import { parseListQuery, buildListResponse } from "../utils/listQuery.js";
import { userAdminView, loginActivityView } from "../utils/serializers/admin.js";
import { revokeAllForUser } from "./sessionService.js";
import { auditService } from "./auditService.js";
import { batched } from "../utils/batched.js";

export const LIST_SPEC = Object.freeze({
  sortable: ["createdAt", "lastLoginAt", "name", "email"],
  defaultSort: "createdAt:desc",
  searchFields: ["name", "email"],
  filters: { role: [...ROLE_LIST], isActive: "bool", planCode: Object.values(PLAN_CODES) },
  dateField: "createdAt",
});

const notFound = () => new HttpError(404, "User not found", "NOT_FOUND");

// Shared by users, sessions and profiles: nobody acts on themselves or on an equal or higher rank.
export const assertCanActOn = (actor, target, { allowSelf = false } = {}) => {
  if (String(actor.id) === String(target._id)) {
    if (allowSelf) return;
    throw new HttpError(403, "You cannot do this to your own account", "CANNOT_MODIFY_SELF");
  }
  if (!outranks(actor.role, target.role)) {
    throw new HttpError(403, "This account has an equal or higher role than yours", "RANK_TOO_LOW");
  }
};

export const createAdminUserService = ({
  users = User,
  profiles = Profile,
  subscriptions = Subscription,
  attempts = LoginAttempt,
  revokeAll = revokeAllForUser,
  audit = auditService,
  compare = (plain, hash) => bcrypt.compare(plain, hash),
  now = () => new Date(),
} = {}) => {
  const load = async (userId) => {
    const user = await users.findById(userId).select("+adminNote");
    if (!user) throw notFound();
    return user;
  };

  const liveByUser = async (ids) =>
    new Map((await subscriptions.find({ userId: { $in: ids }, isLive: true }).lean()).map((s) => [String(s.userId), s]));

  const listQueryFor = async (query) => {
    const parsed = parseListQuery(query, LIST_SPEC);
    const { planCode, ...filter } = parsed.filter;
    if (planCode) {
      const rows = await subscriptions.find({ planCode, isLive: true }).select("userId").lean();
      filter._id = { $in: rows.map((r) => r.userId) };
    }
    return { ...parsed, filter };
  };

  // Fixed number of queries per page, never one per user.
  const list = async (query) => {
    const { filter, sort, skip, limit, page } = await listQueryFor(query);
    const [rows, total] = await Promise.all([
      users.find(filter).select("+adminNote").sort(sort).skip(skip).limit(limit).lean(),
      users.countDocuments(filter),
    ]);
    const ids = rows.map((r) => r._id);
    const [subs, owned] = await Promise.all([liveByUser(ids), profiles.find({ user: { $in: ids }, isActive: true }).select("user").lean()]);
    const counts = new Map();
    for (const p of owned) counts.set(String(p.user), (counts.get(String(p.user)) ?? 0) + 1);
    const items = rows.map((r) => userAdminView(r, { subscription: subs.get(String(r._id)), profileCount: counts.get(String(r._id)) ?? 0 }));
    return buildListResponse(items, total, page, limit);
  };

  const get = async (userId) => {
    const user = await load(userId);
    const [profileCount, subs, recent] = await Promise.all([
      profiles.countDocuments({ user: user._id, isActive: true }),
      liveByUser([user._id]),
      attempts.find({ user: user._id }).sort({ at: -1 }).limit(5).lean(),
    ]);
    return {
      ...userAdminView(user, { profileCount, subscription: subs.get(String(user._id)) }),
      renewsAt: subs.get(String(user._id))?.currentPeriodEnd ?? null,
      recentLogins: recent.map((r) => loginActivityView(r)),
    };
  };

  const setActive = async (actor, userId, isActive, reason = "") => {
    const user = await load(userId);
    assertCanActOn(actor, user);
    if (user.isActive === isActive) return userAdminView(user);
    user.isActive = isActive;
    user.deactivatedAt = isActive ? null : now();
    user.deactivatedBy = isActive ? null : actor.id;
    await user.save();
    if (!isActive) await revokeAll(user._id, { reason: "admin" });
    await audit.record({
      actor, action: isActive ? "user.activate" : "user.deactivate", targetType: "user", targetId: user._id,
      targetLabel: user.email, meta: { reason: String(reason).slice(0, 200) },
    });
    return userAdminView(user);
  };

  const changeRole = async (actor, userId, newRole, password) => {
    if (!can(actor.role, "users:role")) throw new HttpError(403, "You do not have permission to change roles", "FORBIDDEN");
    if (String(actor.id) === String(userId)) throw new HttpError(403, "You cannot change your own role", "CANNOT_MODIFY_SELF");
    if (!ROLE_LIST.includes(newRole)) throw new HttpError(400, "Unknown role", "VALIDATION_ERROR", { fields: { role: "Unknown role" } });
    if (newRole === ROLES.SUPERADMIN) {
      throw new HttpError(403, "A superadmin can only be created with the make-admin script", "RANK_TOO_LOW");
    }
    // Step-up: the actor proves it is really them. The hash never leaves this function.
    const me = await users.findById(actor.id).select("+password");
    const ok = typeof password === "string" && password.length > 0 && me?.password && (await compare(password, me.password));
    if (!ok) {
      await audit.record({ actor, action: "role.change", targetType: "user", targetId: userId, summary: "password check failed", result: "failure" });
      // 403, not 401: the frontend logs the user out on 401.
      throw new HttpError(403, "Enter your password to change a role", "STEP_UP_REQUIRED");
    }
    const user = await load(userId);
    assertCanActOn(actor, user);
    const from = user.role;
    if (from === newRole) return userAdminView(user);
    user.role = newRole;
    await user.save();
    await revokeAll(user._id, { reason: "admin" }); // the new role starts with a clean login
    await audit.record({ actor, action: "role.change", targetType: "user", targetId: user._id, targetLabel: user.email, meta: { from, to: newRole } });
    return userAdminView(user);
  };

  const setNote = async (actor, userId, note) => {
    const user = await load(userId);
    assertCanActOn(actor, user);
    const text = String(note ?? "").trim();
    if (text.length > 500) throw new HttpError(400, "Note can be at most 500 characters", "VALIDATION_ERROR", { fields: { note: "Too long" } });
    user.adminNote = text;
    await user.save();
    await audit.record({ actor, action: "user.note", targetType: "user", targetId: user._id, targetLabel: user.email, meta: { length: text.length } });
    return userAdminView(user);
  };

  const exportQuery = async (query) => {
    const { filter, sort } = await listQueryFor(query);
    const withPlan = async (rows) => {
      const subs = await liveByUser(rows.map((r) => r._id));
      return rows.map((r) => ({ ...userAdminView(r, { subscription: subs.get(String(r._id)) }) }));
    };
    return { total: await users.countDocuments(filter), cursor: batched(users.find(filter).sort(sort).lean().cursor(), withPlan) };
  };

  return { list, get, setActive, changeRole, setNote, exportQuery };
};

export const adminUserService = createAdminUserService();
