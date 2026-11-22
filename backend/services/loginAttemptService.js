import LoginAttempt from "../models/LoginAttempt.js";
import { env } from "../config/env.js";
import {
  EMAIL_MAX_FAILURES_PER_HOUR,
  RECENT_FAILURES_WINDOW_MIN,
} from "../config/constants.js";

const MIN = 60 * 1000;

// Only wrong credentials count as failures. "locked", "inactive" and "reset_required"
// attempts are recorded for audit but must not extend a lockout.
const isCountedFailure = (a) => !a.success && (a.reason === "bad_password" || a.reason === "no_user");

/**
 * PURE lockout math (no DB, no clock). `attempts` = this email's attempts from the last hour.
 *
 *  - pair rule : >= maxFailures failures from THIS ip inside the window (and after the last
 *                success) lock that email+ip pair until lastFailure + lockMin.
 *                An attacker therefore cannot lock the real owner out from another IP.
 *  - email cap : >= emailMaxFailures failures from ANY ip in the last hour lock the email,
 *                which blunts attackers who rotate IPs.
 *  - a success naturally resets both counters: only failures after it are counted.
 */
export const computeLockState = (attempts, now, cfg) => {
  const {
    ip,
    maxFailures = 5,
    windowMin = 15,
    lockMin = 15,
    emailMaxFailures = EMAIL_MAX_FAILURES_PER_HOUR,
    emailWindowMin = 60,
  } = cfg;
  const nowMs = now.getTime();
  const time = (a) => new Date(a.at).getTime();

  const lastSuccessMs = attempts.filter((a) => a.success).reduce((max, a) => Math.max(max, time(a)), 0);

  const check = (failures, limit, reason) => {
    if (failures.length < limit) return null;
    const lastFailureMs = Math.max(...failures.map(time));
    const lockedUntilMs = lastFailureMs + lockMin * MIN;
    if (lockedUntilMs <= nowMs) return null;
    return {
      locked: true,
      reason,
      failures: failures.length,
      retryAfterSec: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)),
    };
  };

  const pairFailures = attempts.filter(
    (a) => isCountedFailure(a) && a.ip === ip && time(a) > Math.max(nowMs - windowMin * MIN, lastSuccessMs),
  );
  const emailFailures = attempts.filter(
    (a) => isCountedFailure(a) && time(a) > Math.max(nowMs - emailWindowMin * MIN, lastSuccessMs),
  );

  return (
    check(pairFailures, maxFailures, "pair") ||
    check(emailFailures, emailMaxFailures, "email") || {
      locked: false,
      reason: null,
      failures: pairFailures.length,
      retryAfterSec: 0,
    }
  );
};

export const getLockState = async (email, ip, now = new Date()) => {
  const attempts = await LoginAttempt.find({ email, at: { $gt: new Date(now.getTime() - 60 * MIN) } })
    .select("ip success reason at")
    .lean();
  return computeLockState(attempts, now, {
    ip,
    maxFailures: env.LOGIN_MAX_FAILURES,
    windowMin: env.LOGIN_WINDOW_MIN,
    lockMin: env.LOGIN_LOCK_MIN,
  });
};

export const recordAttempt = (fields) => LoginAttempt.create(fields);

// Failed attempts for this email (any IP) in the 30 minutes before `now`.
export const countRecentFailures = (email, now = new Date()) =>
  LoginAttempt.countDocuments({
    email,
    success: false,
    reason: { $in: ["bad_password", "no_user"] },
    at: { $gt: new Date(now.getTime() - RECENT_FAILURES_WINDOW_MIN * MIN), $lte: now },
  });

// Up to 100 successful logins from the last 90 days: the baseline for assessLogin().
export const getSuccessfulLoginHistory = (userId) =>
  LoginAttempt.find({ user: userId, success: true })
    .sort({ at: -1 })
    .limit(100)
    .select("fingerprint country ipPrefix at")
    .lean();
