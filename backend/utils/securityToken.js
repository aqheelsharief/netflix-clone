import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import SecurityToken from "../models/SecurityToken.js";
import HttpError from "./HttpError.js";

// Signed, expiring, SINGLE-USE links for "This wasn't me" (purpose "revoke")
// and password reset (purpose "reset"). Signed with SECURITY_TOKEN_SECRET,
// never with JWT_SECRET, so a login token can never be replayed as a link.
//
// `store` and `now` are injectable so tests don't need MongoDB or a real clock.

const invalid = () =>
  new HttpError(400, "This link is invalid or has already been used.", "LINK_INVALID");

export const createSecurityToken = async (
  { purpose, userId, sessionId = null, ttlSec },
  { store = SecurityToken, now = new Date() } = {},
) => {
  const jti = crypto.randomBytes(16).toString("hex");
  const issuedAt = Math.floor(now.getTime() / 1000);

  const token = jwt.sign(
    {
      purpose,
      uid: String(userId),
      ...(sessionId ? { sid: String(sessionId) } : {}),
      jti,
      iat: issuedAt,
    },
    env.SECURITY_TOKEN_SECRET,
    { expiresIn: ttlSec, algorithm: "HS256" },
  );

  await store.create({
    jti,
    purpose,
    user: userId,
    session: sessionId,
    expiresAt: new Date(now.getTime() + ttlSec * 1000),
  });

  return { token, jti };
};

// Verifies signature + expiry + purpose, then atomically marks it used.
// ANY failure (tampered, wrong purpose, expired, reused) throws the same LINK_INVALID.
export const consumeSecurityToken = async (
  token,
  purpose,
  { store = SecurityToken, now = new Date() } = {},
) => {
  let payload;
  try {
    payload = jwt.verify(String(token ?? ""), env.SECURITY_TOKEN_SECRET, {
      algorithms: ["HS256"],
      clockTimestamp: Math.floor(now.getTime() / 1000),
    });
  } catch {
    throw invalid();
  }

  if (payload.purpose !== purpose || !payload.jti || !payload.uid) throw invalid();

  const row = await store.findOneAndUpdate(
    { jti: payload.jti, purpose, usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
  );
  if (!row) throw invalid();

  return { userId: payload.uid, sessionId: payload.sid || null, jti: payload.jti };
};

// Dedupe key for "resend the reset link": at most one email per user per `windowMin`.
// Pure, so it is unit-tested without a database.
export const resetResendKey = (userId, now = new Date(), windowMin = 10) =>
  `reset:${userId}:${Math.floor(now.getTime() / (windowMin * 60 * 1000))}`;
