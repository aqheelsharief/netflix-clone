import crypto from "node:crypto";
import mongoose from "mongoose";
import Session from "../models/Session.js";
import LoginAttempt from "../models/LoginAttempt.js";
import { env } from "../config/env.js";
import {
  ACTIVITY_LIST_CAP,
  SESSION_LIST_CAP,
  SESSION_PURGE_AFTER_DAYS,
} from "../config/constants.js";
import { describeClient, parseUserAgent } from "../utils/clientInfo.js";
import { streamLeases } from "./entitlementService.js";

const DAY = 24 * 60 * 60 * 1000;

export const createSession = async (user, req, now = new Date(), client = describeClient(req)) => {
  const expiresAt = new Date(now.getTime() + env.SESSION_TTL_DAYS * DAY);
  return Session.create({
    user: user._id,
    sid: crypto.randomBytes(16).toString("hex"),
    deviceLabel: client.deviceLabel,
    deviceType: client.deviceType,
    browser: client.browser,
    os: client.os,
    fingerprint: client.fingerprint,
    ip: client.ip,
    ipMasked: client.ipMasked,
    country: client.country,
    city: client.city,
    location: client.location,
    lastActiveAt: now,
    expiresAt,
    purgeAt: new Date(expiresAt.getTime() + SESSION_PURGE_AFTER_DAYS * DAY),
  });
};

const releaseLeases = async (userId, sids) => {
  try {
    await streamLeases.releaseSessions(userId, sids);
  } catch (error) {
    console.warn(`[session] could not release stream leases: ${error.message}`);
  }
};

// Accepts a Mongo _id (24 hex) or a sid (32 hex). Idempotent: revoking twice is a no-op.
export const revokeSession = async (idOrSid, reason, now = new Date()) => {
  const filter = mongoose.isValidObjectId(idOrSid) && String(idOrSid).length === 24
    ? { _id: idOrSid }
    : { sid: String(idOrSid) };
  const target = await Session.findOne({ ...filter, revokedAt: null }).select("sid user").lean();
  const result = await Session.updateOne(
    { ...filter, revokedAt: null },
    { $set: { revokedAt: now, revokeReason: reason } },
  );
  // A signed-out device must stop streaming and free its slot (billing, stage 7). Never fails the sign-out.
  if (target) await releaseLeases(target.user, [target.sid]);
  return result.modifiedCount > 0;
};

export const revokeAllForUser = async (userId, { exceptSessionId = null, reason, now = new Date() } = {}) => {
  const filter = { user: userId, revokedAt: null };
  if (exceptSessionId) filter._id = { $ne: exceptSessionId };
  const affected = await Session.find(filter).select("sid").lean();
  const result = await Session.updateMany(filter, { $set: { revokedAt: now, revokeReason: reason } });
  await releaseLeases(userId, affected.map((s) => s.sid));
  return result.modifiedCount;
};

// Throttled "last active": at most one write per SESSION_TOUCH_MIN minutes.
// Fire-and-forget: a failed touch must never fail the request.
export const touchSession = (session, now = new Date()) => {
  const threshold = new Date(now.getTime() - env.SESSION_TOUCH_MIN * 60 * 1000);
  if (session.lastActiveAt && session.lastActiveAt > threshold) return;
  Session.updateOne({ _id: session._id, lastActiveAt: { $lt: threshold } }, { $set: { lastActiveAt: now } }).catch(
    (error) => console.warn(`[session] touch failed: ${error.message}`),
  );
};

// What the API may show about a session. Whitelist, so `sid`, `ip`, tokens or
// fingerprints can never leak by accident.
export const toSessionItem = (s, currentId) => ({
  id: String(s._id),
  deviceLabel: s.deviceLabel,
  deviceType: s.deviceType,
  browser: s.browser,
  os: s.os,
  location: s.location,
  ipMasked: s.ipMasked,
  createdAt: s.createdAt,
  lastActiveAt: s.lastActiveAt,
  isCurrent: currentId ? String(s._id) === String(currentId) : false,
});

export const getActiveSessions = async (userId, currentId, now = new Date()) => {
  const rows = await Session.find({ user: userId, revokedAt: null, expiresAt: { $gt: now } })
    .sort({ lastActiveAt: -1 })
    .limit(SESSION_LIST_CAP)
    .select("-sid -ip -fingerprint -purgeAt -user -__v")
    .lean();
  return rows.map((row) => toSessionItem(row, currentId));
};

const endStatus = (s, now) => {
  if (!s.revokedAt) return s.expiresAt > now ? "active" : "expired";
  return s.revokeReason === "logout" ? "signed_out" : "revoked";
};

// "Recent login activity": recent logins (incl. ended ones, with logout time) plus
// failed attempts against this account, newest first.
export const getRecentActivity = async (userId, currentId, now = new Date()) => {
  const [sessions, failures] = await Promise.all([
    Session.find({ user: userId })
      .sort({ createdAt: -1 })
      .limit(ACTIVITY_LIST_CAP)
      .select("-sid -ip -fingerprint -purgeAt -user -__v")
      .lean(),
    LoginAttempt.find({ user: userId, success: false, reason: { $in: ["bad_password", "locked"] } })
      .sort({ at: -1 })
      .limit(ACTIVITY_LIST_CAP)
      .select("at reason userAgent location ipMasked")
      .lean(),
  ]);

  const items = [
    ...sessions.map((s) => ({
      id: String(s._id),
      kind: "login",
      at: s.createdAt,
      deviceLabel: s.deviceLabel,
      location: s.location,
      ipMasked: s.ipMasked,
      status: endStatus(s, now),
      endedAt: s.revokedAt || (s.expiresAt <= now ? s.expiresAt : null),
      isCurrent: currentId ? String(s._id) === String(currentId) : false,
    })),
    ...failures.map((f) => ({
      id: String(f._id),
      kind: "failed_login",
      at: f.at,
      deviceLabel: parseUserAgent(f.userAgent).deviceLabel,
      location: f.location || "Unknown",
      ipMasked: f.ipMasked || "Unknown",
      status: f.reason === "locked" ? "blocked" : "failed",
      endedAt: null,
      isCurrent: false,
    })),
  ];

  return items.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, ACTIVITY_LIST_CAP);
};
