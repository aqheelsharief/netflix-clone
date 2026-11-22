import bcrypt from "bcrypt";
import { z } from "zod";
import User from "../models/User.js";
import Profile from "../models/Profile.js";
import HttpError from "../utils/HttpError.js";
import generateToken from "../utils/generateToken.js";
import { env } from "../config/env.js";
import { RESET_LINK_TTL_SEC, REVOKE_LINK_TTL_SEC } from "../config/constants.js";
import { describeClient } from "../utils/clientInfo.js";
import { getAlertSettings } from "../utils/alertSettings.js";
import { createSecurityToken, consumeSecurityToken, resetResendKey } from "../utils/securityToken.js";
import EmailLog from "../models/EmailLog.js";
import { createSession, revokeSession, revokeAllForUser } from "../services/sessionService.js";
import {
  countRecentFailures,
  getLockState,
  getSuccessfulLoginHistory,
  recordAttempt,
} from "../services/loginAttemptService.js";
import { assessLogin } from "../services/loginRiskService.js";
import { queueEmail } from "../services/emailService.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROFILE_NAME_MAX = 30; // Profile.name allows 30, User.name allows 50

// Used so a "user not found" login takes as long as a "wrong password" login.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);

const sanitizeUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  isActive: user.isActive,
  createdAt: user.createdAt,
  role: user.role,
});

const getActiveProfiles = (userId) =>
  Profile.find({ user: userId, isActive: true }).sort({ createdAt: 1 });

// Whitelist: never send sid, ip or the token itself.
const sessionSummary = (session) => ({
  id: String(session._id),
  createdAt: session.createdAt,
  expiresAt: session.expiresAt,
});

// Emails must never block or break a request: queue in the background, log failures.
const background = (label, work) =>
  Promise.resolve()
    .then(work)
    .catch((error) => console.warn(`[auth] ${label} failed: ${error.message}`));

const lockedError = (lock) => {
  const minutes = Math.max(1, Math.ceil(lock.retryAfterSec / 60));
  return new HttpError(
    429,
    `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    "TOO_MANY_ATTEMPTS",
    { retryAfterSec: lock.retryAfterSec },
  );
};

const invalidCredentials = () =>
  new HttpError(401, "Invalid email or password", "INVALID_CREDENTIALS");

const attemptFields = (email, client) => ({
  email,
  ip: client.ip,
  ipPrefix: client.ipPrefix,
  ipMasked: client.ipMasked,
  country: client.country,
  location: client.location,
  fingerprint: client.fingerprint,
  deviceLabel: client.deviceLabel,
  userAgent: client.userAgent,
});

// ---- emails -------------------------------------------------------------------

// Creates a single-use reset token and emails the link. Used by the "This wasn't me"
// flow (exported for the security controller) and by the login resend below.
// With `throttleMin`, at most one link per user per window is sent (and no token is
// created for the ones skipped), so nobody can use it to spam an inbox.
export const sendResetLink = async (user, { throttleMin = 0 } = {}) => {
  let dedupeKey;
  if (throttleMin) {
    dedupeKey = resetResendKey(user._id, new Date(), throttleMin);
    if (await EmailLog.exists({ dedupeKey })) return;
  }
  const { token, jti } = await createSecurityToken({
    purpose: "reset",
    userId: user._id,
    ttlSec: RESET_LINK_TTL_SEC,
  });
  await queueEmail({
    to: user.email,
    template: "passwordReset",
    data: {
      name: user.name,
      resetUrl: `${env.CLIENT_URL}/reset-password?token=${encodeURIComponent(token)}`,
    },
    dedupeKey: dedupeKey || `reset:${jti}`,
  });
};

const sendNewLoginAlert = async (user, session, assessment, client, at) => {
  const { token } = await createSecurityToken({
    purpose: "revoke",
    userId: user._id,
    sessionId: session._id,
    ttlSec: REVOKE_LINK_TTL_SEC,
  });
  await queueEmail({
    to: user.email,
    template: "newLogin",
    data: {
      name: user.name,
      deviceLabel: client.deviceLabel,
      location: client.location,
      ipMasked: client.ipMasked,
      at: at.toISOString(),
      reasons: assessment.reasons.map((r) => r.detail),
      revokeUrl: `${env.CLIENT_URL}/security/revoke?token=${encodeURIComponent(token)}`,
    },
    dedupeKey: `newlogin:${session._id}`,
  });
};

// ---- register / login ---------------------------------------------------------

export const register = async (req, res) => {
  const { name, email, password } = req.body ?? {};

  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof password !== "string" ||
    !name.trim() ||
    !email.trim() ||
    !password
  ) {
    throw new HttpError(400, "Please fill all the details", "VALIDATION_ERROR");
  }

  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();

  if (cleanName.length < 2 || cleanName.length > 50) {
    throw new HttpError(400, "Name must be between 2 and 50 characters", "VALIDATION_ERROR");
  }
  if (!EMAIL_REGEX.test(cleanEmail)) {
    throw new HttpError(400, "Please enter a valid email address", "VALIDATION_ERROR");
  }
  // bcrypt only uses the first 72 bytes of a password.
  if (password.length < 6 || password.length > 72) {
    throw new HttpError(400, "Password must be between 6 and 72 characters", "VALIDATION_ERROR");
  }

  if (await User.findOne({ email: cleanEmail })) {
    throw new HttpError(409, "User already exists", "CONFLICT");
  }

  const hashedPassword = await bcrypt.hash(password, 12);

  let user;
  try {
    user = await User.create({ name: cleanName, email: cleanEmail, password: hashedPassword });
  } catch (error) {
    // Two registrations with the same email at the same moment: the unique index
    // rejects the second one.
    if (error?.code === 11000) throw new HttpError(409, "User already exists", "CONFLICT");
    throw error;
  }

  let profiles;
  try {
    profiles = await Profile.insertMany([
      {
        user: user._id,
        name: cleanName.slice(0, PROFILE_NAME_MAX),
        avatar: "",
        isKids: false,
        language: "English",
        maturityLevel: "All",
      },
      {
        user: user._id,
        name: "Kids",
        avatar: "",
        isKids: true,
        language: "English",
        maturityLevel: "7+",
      },
    ]);
  } catch (error) {
    // Don't leave a user behind who has no profiles (they could never retry).
    await User.deleteOne({ _id: user._id });
    throw error;
  }

  const now = new Date();
  const client = describeClient(req);
  const session = await createSession(user, req, now, client);

  // First successful sign-in becomes the baseline for suspicious-login detection.
  await recordAttempt({ ...attemptFields(cleanEmail, client), user: user._id, success: true });
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: now } });

  // Welcome email: exactly once per user (unique dedupeKey), never blocks the response.
  background("welcome email", () =>
    queueEmail({
      to: user.email,
      template: "welcome",
      data: { name: user.name },
      dedupeKey: `welcome:${user._id}`,
    }),
  );

  res.status(201).json({
    success: true,
    message: "Account created successfully",
    token: generateToken(user._id, session.sid),
    user: sanitizeUser(user),
    profiles,
    session: sessionSummary(session),
  });
};

export const login = async (req, res) => {
  const { email, password } = req.body ?? {};

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    throw new HttpError(400, "Please fill all the details", "VALIDATION_ERROR");
  }

  const cleanEmail = email.trim().toLowerCase();
  const now = new Date();
  const client = describeClient(req);
  const base = attemptFields(cleanEmail, client);

  // 1. Locked? Answer BEFORE touching bcrypt. Same answer whether or not the account exists.
  const lock = await getLockState(cleanEmail, client.ip, now);
  if (lock.locked) {
    await recordAttempt({ ...base, success: false, reason: "locked" });
    throw lockedError(lock);
  }

  // 2. Always run bcrypt, even for unknown emails, so timing doesn't reveal which exist.
  const user = await User.findOne({ email: cleanEmail }).select("+password");
  const passwordMatches = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);

  // 3. Bad email or password: identical response either way.
  if (!user || !passwordMatches) {
    await recordAttempt({
      ...base,
      user: user?._id ?? null,
      success: false,
      reason: user ? "bad_password" : "no_user",
    });

    const after = await getLockState(cleanEmail, client.ip);
    if (after.locked) {
      // Alert the owner once per lock window. Never email an address that has no account.
      if (user && getAlertSettings(user).alertOnFailures) {
        const bucket = Math.floor(Date.now() / (env.LOGIN_LOCK_MIN * 60 * 1000));
        background("failed-attempts email", () =>
          queueEmail({
            to: user.email,
            template: "failedAttempts",
            data: {
              name: user.name,
              attempts: after.failures,
              lockMinutes: env.LOGIN_LOCK_MIN,
              ipMasked: client.ipMasked,
              location: client.location,
              at: new Date().toISOString(),
            },
            dedupeKey: `failures:${user._id}:${bucket}`,
          }),
        );
      }
      throw lockedError(after);
    }
    throw invalidCredentials();
  }

  // 4. Right password, but disabled account: same generic answer as a bad password.
  if (!user.isActive) {
    await recordAttempt({ ...base, user: user._id, success: false, reason: "inactive" });
    throw invalidCredentials();
  }

  // 5. "This wasn't me" was used: no session until the password is reset.
  if (user.forcePasswordReset) {
    await recordAttempt({ ...base, user: user._id, success: false, reason: "reset_required" });
    // The first reset link expires after 30 minutes. Without a resend the owner could be
    // locked out for good, so a correct password triggers a fresh link (max 1 per 10 min).
    background("reset link resend", () => sendResetLink(user, { throttleMin: 10 }));
    throw new HttpError(
      403,
      "Your account was secured. We've emailed you a link to set a new password.",
      "PASSWORD_RESET_REQUIRED",
    );
  }

  // 6. Success. Read the history BEFORE recording this login, or it would compare against itself.
  const [successfulLogins, recentFailures] = await Promise.all([
    getSuccessfulLoginHistory(user._id),
    countRecentFailures(cleanEmail, now),
  ]);
  const assessment = assessLogin(
    { successfulLogins, recentFailures },
    {
      fingerprint: client.fingerprint,
      country: client.country,
      ipPrefix: client.ipPrefix,
      isPrivateIp: client.isPrivateIp,
    },
    getAlertSettings(user),
  );

  const session = await createSession(user, req, now, client);

  await recordAttempt({
    ...base,
    user: user._id,
    success: true,
    suspicious: assessment.shouldAlert,
    score: assessment.score,
    reasons: assessment.reasons.map((r) => r.code),
  });
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: now } });

  // Alert only, never block, never delay the response.
  if (assessment.shouldAlert) {
    background("new-login alert", () => sendNewLoginAlert(user, session, assessment, client, now));
  }

  res.status(200).json({
    success: true,
    message: "Login successful",
    token: generateToken(user._id, session.sid),
    user: sanitizeUser(user),
    profiles: await getActiveProfiles(user._id),
    session: sessionSummary(session),
  });
};

export const getMe = async (req, res) => {
  // protect already loaded the user and the session, no need to query again.
  res.status(200).json({
    success: true,
    message: "Session is valid",
    user: sanitizeUser(req.user),
    profiles: await getActiveProfiles(req.user._id),
    session: sessionSummary(req.session),
  });
};

// ---- logout -------------------------------------------------------------------

export const logout = async (req, res) => {
  await revokeSession(req.session._id, "logout");
  res.status(200).json({ success: true, message: "Signed out" });
};

export const logoutAll = async (req, res) => {
  const includeCurrent = req.body?.includeCurrent !== false;
  const revokedCount = await revokeAllForUser(req.user._id, {
    exceptSessionId: includeCurrent ? null : req.session._id,
    reason: "logout_all",
  });
  res.status(200).json({ success: true, message: "Signed out of all devices", revokedCount });
};

// ---- passwords ----------------------------------------------------------------

export const changePasswordSchema = z
  .object({
    currentPassword: z.string({ error: "Current password is required" }).min(1, "Current password is required"),
    newPassword: z
      .string({ error: "New password is required" })
      .min(8, "New password must be at least 8 characters")
      .max(72, "New password must be at most 72 characters"),
  })
  .strict()
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: "New password must be different from the current one",
    path: ["newPassword"],
  });

export const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const client = describeClient(req);
  const email = req.user.email;
  const now = new Date();

  // Guessing the current password counts against the same lockout as login.
  const lock = await getLockState(email, client.ip, now);
  if (lock.locked) throw lockedError(lock);

  const user = await User.findById(req.user._id).select("+password");
  const matches = await bcrypt.compare(currentPassword, user.password);
  if (!matches) {
    await recordAttempt({
      ...attemptFields(email, client),
      user: user._id,
      success: false,
      reason: "bad_password",
    });
    throw new HttpError(401, "Current password is incorrect", "INVALID_CREDENTIALS");
  }

  const hashed = await bcrypt.hash(newPassword, 12);
  await User.updateOne({ _id: user._id }, { $set: { password: hashed, passwordChangedAt: now } });

  // Every OTHER device is signed out; this one stays.
  const revokedCount = await revokeAllForUser(user._id, {
    exceptSessionId: req.session._id,
    reason: "password_changed",
    now,
  });

  background("password-changed email", () =>
    queueEmail({
      to: user.email,
      template: "passwordChanged",
      data: { name: user.name, at: now.toISOString() },
      dedupeKey: `pwchanged:${user._id}:${now.getTime()}`,
    }),
  );

  res.status(200).json({ success: true, message: "Password changed", revokedCount });
};

export const resetPasswordSchema = z
  .object({
    token: z.string({ error: "This link is invalid" }).min(10, "This link is invalid").max(2000),
    newPassword: z
      .string({ error: "New password is required" })
      .min(8, "New password must be at least 8 characters")
      .max(72, "New password must be at most 72 characters"),
  })
  .strict();

// PUBLIC: the signed, single-use reset token is the authorization. The body is validated
// BEFORE the token is consumed, so a too-short password doesn't burn the link.
export const resetPassword = async (req, res) => {
  const now = new Date();
  const { userId } = await consumeSecurityToken(req.body.token, "reset", { now });

  const user = await User.findById(userId);
  if (!user) {
    throw new HttpError(400, "This link is invalid or has already been used.", "LINK_INVALID");
  }

  const hashed = await bcrypt.hash(req.body.newPassword, 12);
  await User.updateOne(
    { _id: user._id },
    { $set: { password: hashed, forcePasswordReset: false, passwordChangedAt: now } },
  );
  await revokeAllForUser(user._id, { reason: "password_changed", now });

  background("password-changed email", () =>
    queueEmail({
      to: user.email,
      template: "passwordChanged",
      data: { name: user.name, at: now.toISOString() },
      dedupeKey: `pwchanged:${user._id}:${now.getTime()}`,
    }),
  );

  res.status(200).json({ success: true, message: "Password updated. You can now log in." });
};
