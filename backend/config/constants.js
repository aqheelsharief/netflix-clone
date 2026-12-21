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
  FORBIDDEN: 403,
  // Streaming & progress (Task 2)
  STREAM_TOKEN_INVALID: 401,
  STREAM_TOKEN_EXPIRED: 401,
  CONTENT_RESTRICTED: 403,
  VIDEO_NOT_FOUND: 404,
  VIDEO_UNAVAILABLE: 422,
  UNSUPPORTED_CONTENT_TYPE: 400,
  // Series (Task 5)
  CONFLICT: 409,
  HAS_CHILDREN: 409,
  PUBLISH_BLOCKED: 409,
  // Billing (Task 4)
  SUBSCRIPTION_REQUIRED: 402,
  // 429, not 409: doc 1 (D8, acceptance 6) and the Task 2 stub comment say 429. Doc 2's table said 409.
  STREAM_LIMIT_REACHED: 409,
  PLAN_NOT_FOUND: 404,
  SUBSCRIPTION_ALREADY_ACTIVE: 409,
  NO_ACTIVE_SUBSCRIPTION: 404,
  INVALID_PLAN_CHANGE: 400,
  PAYMENT_SIGNATURE_INVALID: 400,
  WEBHOOK_SIGNATURE_INVALID: 400,
  PAYMENT_PROVIDER_ERROR: 502,
  QUALITY_NOT_ALLOWED: 403,
  STREAM_LEASE_EXPIRED: 403,
});

// What a progress row / stream token can point at. Only "movie" is playable today;
// Task 5 (series) adds "episode" here and in services/contentResolver.js.
export const PLAYABLE_CONTENT_TYPES = Object.freeze(["movie", "episode"]);
export const CONTENT_TYPES = Object.freeze(["movie", "series", "episode"]);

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

// ---------- Series (Task 5) ----------
// The one list of maturity levels (movie controller, profile controller and the series models import it).
export const MATURITY_LEVELS = Object.freeze(["All", "7+", "13+", "16+", "18+"]);
export const SERIES_STATUSES = Object.freeze(["ongoing", "ended"]);
// Pagination contract shared by every list endpoint (same numbers the movie list already uses).
export const PAGE = Object.freeze({ DEFAULT_LIMIT: 20, MAX_LIMIT: 100, EPISODES_DEFAULT_LIMIT: 50 });
// A resume never lands closer than this to the end of an episode.
export const RESUME_END_GUARD_SEC = 5;

// ---------- Billing (Task 4) ----------
export const SUBSCRIPTION_STATUS = Object.freeze({
  INCOMPLETE: "incomplete",
  ACTIVE: "active",
  PAST_DUE: "past_due",
  CANCELED: "canceled",
  EXPIRED: "expired",
});
export const PAYMENT_STATUS = Object.freeze({
  CREATED: "created",
  AUTHORIZED: "authorized",
  CAPTURED: "captured",
  FAILED: "failed",
  REFUNDED: "refunded",
});
export const PLAN_CODES = Object.freeze({ BASIC: "basic", STANDARD: "standard", PREMIUM: "premium" });
// Renditions we know about, lowest first.
export const QUALITY_LADDER = Object.freeze([480, 720, 1080]);

export const BILLING_PROVIDERS = Object.freeze(["razorpay", "simulated"]);
export const PAYMENT_KINDS = Object.freeze(["initial", "renewal", "upgrade_proration"]);
export const PAYMENT_METHODS = Object.freeze(["card", "upi", "netbanking", "wallet"]);
export const WEBHOOK_STATUS = Object.freeze({
  RECEIVED: "received",
  PROCESSING: "processing",
  PROCESSED: "processed",
  FAILED: "failed",
  IGNORED: "ignored",
});
// Statuses in which a user still "has" a subscription (the live one the partial unique index protects).
export const LIVE_SUBSCRIPTION_STATUSES = Object.freeze(["incomplete", "active", "past_due"]);
export const WEBHOOK_EVENT_TTL_DAYS = 30;
