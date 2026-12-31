// Admin view of another user's sessions. Raw IPs and session ids never leave the server.
import User from "../models/User.js";
import Session from "../models/Session.js";
import LoginAttempt from "../models/LoginAttempt.js";
import HttpError from "../utils/HttpError.js";
import { can } from "../config/permissions.js";
import { parseListQuery, buildListResponse } from "../utils/listQuery.js";
import { sessionAdminView, loginActivityView } from "../utils/serializers/admin.js";
import { getActiveSessions, revokeSession, revokeAllForUser } from "./sessionService.js";
import { assertCanActOn } from "./adminUserService.js";
import { auditService } from "./auditService.js";

export const ACTIVITY_SPEC = Object.freeze({
  sortable: ["at"],
  defaultSort: "at:desc",
  searchFields: ["email"],
  filters: { success: "bool", user: "id" },
  dateField: "at",
});

export const createAdminSessionService = ({
  users = User,
  sessions = Session,
  attempts = LoginAttempt,
  active = getActiveSessions,
  revoke = revokeSession,
  revokeAll = revokeAllForUser,
  audit = auditService,
} = {}) => {
  const target = async (userId) => {
    const user = await users.findById(userId);
    if (!user) throw new HttpError(404, "User not found", "NOT_FOUND");
    return user;
  };

  const listForUser = async (userId) => {
    await target(userId);
    // getActiveSessions already whitelists its fields.
    return active(userId, null);
  };

  const revokeOne = async (actor, userId, sessionRef) => {
    const user = await target(userId);
    assertCanActOn(actor, user);
    // Matching on user too stops revoking someone else's session through this user's URL.
    const session = await sessions.findOne({ _id: sessionRef, user: user._id }).lean();
    if (!session) throw new HttpError(404, "Session not found", "NOT_FOUND");
    const revoked = await revoke(String(session._id), "admin");
    await audit.record({ actor, action: "session.revoke", targetType: "session", targetId: session._id, targetLabel: user.email });
    return { revoked, session: sessionAdminView(session) };
  };

  const forceLogout = async (actor, userId) => {
    const user = await target(userId);
    assertCanActOn(actor, user);
    const count = await revokeAll(user._id, { reason: "admin" });
    await audit.record({ actor, action: "session.revoke_all", targetType: "user", targetId: user._id, targetLabel: user.email, meta: { count } });
    return { count };
  };

  const recentLoginActivity = async (actor, query) => {
    const { filter, sort, skip, limit, page } = parseListQuery(query, ACTIVITY_SPEC);
    const [rows, total] = await Promise.all([attempts.find(filter).sort(sort).skip(skip).limit(limit).lean(), attempts.countDocuments(filter)]);
    const showEmail = can(actor.role, "users:write"); // admins only
    return buildListResponse(rows.map((r) => loginActivityView(r, { showEmail })), total, page, limit);
  };

  return { listForUser, revokeOne, forceLogout, recentLoginActivity };
};

export const adminSessionService = createAdminSessionService();
