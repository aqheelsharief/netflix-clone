import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env.js";
import { ADMIN_LIMITS } from "../config/constants.js";

// Shared handler: same JSON shape as the rest of the API.
const handler = (message) => (req, res) => {
  const resetTime = req.rateLimit?.resetTime;
  const retryAfterSec = resetTime
    ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
    : 60;
  res.set("Retry-After", String(retryAfterSec));
  res.status(429).json({ success: false, message, code: "RATE_LIMITED", retryAfterSec });
};

// Exported so other limiter files (billing) answer with the same 429 body.
export const rateLimitHandler = handler;

const base = {
  standardHeaders: "draft-7",
  legacyHeaders: false,
};

// Login: counts only FAILED attempts (successful logins don't burn the budget),
// keyed by IP so one attacker can't lock out a victim's email.
export const loginLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  handler: handler("Too many failed login attempts. Try again in a few minutes."),
});

// Register: counts every attempt, stricter.
export const registerLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  handler: handler("Too many sign-up attempts from this network. Try again later."),
});

// Public one-click email links (revoke / reset) and the reset-password form:
// cheap to call, so keep guessing and spamming expensive.
export const securityLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  handler: handler("Too many requests. Try again in a few minutes."),
});

// ---- Streaming & progress (Task 2). Mount these AFTER protect: they count per USER. ----
const perUser = (req) => (req.user ? `u:${req.user._id}` : ipKeyGenerator(req.ip));

// Autosave sends about 4 requests a minute per open player; this leaves room for several tabs.
export const progressLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: () => env.PROGRESS_RATE_PER_MIN,
  keyGenerator: perUser,
  handler: handler("Too many progress updates. Slow down."),
});

// Asking for a video URL: once per play plus the occasional refresh.
export const streamTokenLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: perUser,
  handler: handler("Too many playback requests. Try again in a moment."),
});

// ---- Recommendations & feedback (Task 1). Mount AFTER protect: they count per USER. ----
// A normal Browse load is 1 home call plus a few "Load more" calls, so 60/min leaves room for tabs
// and profile switching but stops loops. (Groq cost is bounded by the cache, not by this.)
export const recommendationLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: () => env.REC_RATE_PER_MIN,
  keyGenerator: perUser,
  handler: handler("Too many requests, slow down."),
});

export const feedbackLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: () => env.FEEDBACK_RATE_PER_MIN,
  keyGenerator: perUser,
  handler: handler("Too many requests, slow down."),
});

// ---- Series admin (Task 5). Tune the numbers here. Mount AFTER protect + requireAdmin. ----
export const ADMIN_WRITE_LIMIT = 120; // admin POST/PATCH/DELETE of series, seasons, publish routes, per IP
export const ADMIN_WRITE_WINDOW_MIN = 15;
export const EPISODE_UPLOAD_LIMIT = 20; // episode video uploads per user per hour (disk space: 100 MB each)

export const adminWriteLimiter = rateLimit({
  ...base,
  windowMs: ADMIN_WRITE_WINDOW_MIN * 60 * 1000,
  limit: ADMIN_WRITE_LIMIT,
  handler: handler("Too many admin changes. Try again in a few minutes."),
});

// Mount right BEFORE multer, so a refused request never writes a byte.
export const episodeUploadLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: EPISODE_UPLOAD_LIMIT,
  keyGenerator: perUser,
  handler: handler("Too many video uploads this hour. Try again later."),
});

// ---- Admin API (Task 6). In memory, per process: several instances would multiply the limits. ----
// A factory so tests get fresh counters.
export const createAdminApiLimiters = (rate = ADMIN_LIMITS.RATE) => {
  const make = (limit, message, { minutes = 15, key = perUser, countFailures = true } = {}) =>
    rateLimit({
      ...base,
      windowMs: minutes * 60 * 1000,
      limit,
      keyGenerator: key,
      skipFailedRequests: !countFailures,
      handler: handler(message),
    });
  const slow = "Too many admin requests. Try again in a few minutes.";
  return {
    ip: make(rate.ip, slow, { key: (req) => ipKeyGenerator(req.ip) }),
    user: make(rate.user, slow),
    write: make(rate.write, "Too many admin changes. Try again in a few minutes."),
    // A bad date range must not eat the quota.
    analytics: make(rate.analytics, slow, { countFailures: false }),
    exports: make(rate.exportPerHour, "Too many exports this hour. Try again later.", { minutes: 60, countFailures: false }),
    stepUp: make(rate.stepUp, "Too many password checks. Try again in a few minutes."), // wrong passwords count
    upload: make(rate.uploadPerHour, "Too many uploads this hour. Try again later.", { minutes: 60 }),
  };
};
export const adminApiLimiters = createAdminApiLimiters();
