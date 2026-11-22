export const ROLES = Object.freeze({ USER: "user", ADMIN: "admin" });

export const REVOKE_REASONS = Object.freeze([
  "logout",
  "logout_all",
  "revoked_by_user",
  "revoked_others",
  "password_changed",
  "security_link",
  "admin",
]);

export const ATTEMPT_REASONS = Object.freeze([
  "bad_password",
  "no_user",
  "locked",
  "inactive",
  "reset_required",
]);

// Error codes the frontend can switch on (see utils/HttpError.js).
export const ERROR_CODES = Object.freeze({
  UNAUTHENTICATED: 401,
  SESSION_REQUIRED: 401,
  SESSION_REVOKED: 401,
  SESSION_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  TOO_MANY_ATTEMPTS: 429,
  PASSWORD_RESET_REQUIRED: 403,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  LINK_INVALID: 400,
  RATE_LIMITED: 429,
});

export const SECURITY_TOKEN_PURPOSES = Object.freeze({
  REVOKE: "revoke",
  RESET: "reset",
});

export const REVOKE_LINK_TTL_SEC = 48 * 60 * 60;
export const RESET_LINK_TTL_SEC = 30 * 60;

export const SESSION_LIST_CAP = 50;
export const ACTIVITY_LIST_CAP = 20;
export const SESSION_PURGE_AFTER_DAYS = 30;
export const LOGIN_ATTEMPT_TTL_DAYS = 90;

// Per-email cap across all IPs (blunts attackers who rotate IPs).
export const EMAIL_MAX_FAILURES_PER_HOUR = 20;
// "Repeated failures before success" looks this far back.
export const RECENT_FAILURES_WINDOW_MIN = 30;

export const EMAIL_MAX_ATTEMPTS = 5;
export const EMAIL_STUCK_MIN = 5;
