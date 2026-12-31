// One place for environment config.
// `env` reads process.env lazily (getters), so it works no matter when dotenv ran
// and tests can set variables before using it. Call validateEnv() once at startup.

const int = (name, fallback) => {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

// Like int(), but allows decimals and 0 (needed for the recommendation weights).
const float = (name, fallback) => {
  const n = Number.parseFloat(process.env[name] ?? "");
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

// Integer that may be 0 (0 = "off" for the billing jobs). Anything invalid falls back.
const intOrZero = (name, fallback) => {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const bool = (name, fallback = false) => {
  const raw = (process.env[name] ?? "").trim().toLowerCase();
  if (raw === "") return fallback;
  return raw === "true" || raw === "1";
};

const parseTrustProxy = () => {
  const raw = (process.env.TRUST_PROXY ?? "").trim().toLowerCase();
  if (raw === "") return process.env.NODE_ENV === "production" ? 1 : false;
  if (raw === "false" || raw === "0") return false;
  if (raw === "true") return true;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : raw; // allow "loopback", subnet strings, ...
};

export const env = {
  get NODE_ENV() {
    return process.env.NODE_ENV || "development";
  },
  get isProduction() {
    return this.NODE_ENV === "production";
  },
  get PORT() {
    return int("PORT", 5000);
  },
  get MONGO_URI() {
    return process.env.MONGO_URI;
  },
  get JWT_SECRET() {
    return process.env.JWT_SECRET;
  },
  // Separate secret for the one-click email links (revoke / reset).
  get SECURITY_TOKEN_SECRET() {
    return process.env.SECURITY_TOKEN_SECRET;
  },
  // Separate secret for stream URLs (?t=...). A stream token must never double as a login JWT.
  get STREAM_TOKEN_SECRET() {
    return process.env.STREAM_TOKEN_SECRET;
  },
  get CLIENT_URL() {
    // First entry if several origins are listed (CLIENT_URL doubles as the CORS list).
    const first = (process.env.CLIENT_URL || "http://localhost:3000")
      .split(",")[0]
      .trim()
      .replace(/\/+$/, "");
    return first || "http://localhost:3000";
  },
  get TRUST_PROXY() {
    return parseTrustProxy();
  },

  get MAIL_TRANSPORT() {
    return (process.env.MAIL_TRANSPORT || "console").toLowerCase();
  },
  get MAIL_FROM() {
    return process.env.MAIL_FROM || "Netflix Clone <no-reply@netflix-clone.local>";
  },
  get SMTP_HOST() {
    return process.env.SMTP_HOST;
  },
  get SMTP_PORT() {
    return int("SMTP_PORT", 587);
  },
  get SMTP_USER() {
    return process.env.SMTP_USER;
  },
  get SMTP_PASS() {
    return process.env.SMTP_PASS;
  },

  get LOGIN_MAX_FAILURES() {
    return int("LOGIN_MAX_FAILURES", 5);
  },
  get LOGIN_WINDOW_MIN() {
    return int("LOGIN_WINDOW_MIN", 15);
  },
  get LOGIN_LOCK_MIN() {
    return int("LOGIN_LOCK_MIN", 15);
  },
  get SESSION_TTL_DAYS() {
    return int("SESSION_TTL_DAYS", 7);
  },
  get SESSION_TOUCH_MIN() {
    return int("SESSION_TOUCH_MIN", 5);
  },
  get ALERT_DEFAULT_THRESHOLD() {
    return Math.min(100, Math.max(10, int("ALERT_DEFAULT_THRESHOLD", 40)));
  },

  // ---- Streaming & watch progress (Task 2) ----
  // Lifetime of a stream URL. The player asks for a fresh one before it runs out.
  get STREAM_TOKEN_TTL_SEC() {
    return int("STREAM_TOKEN_TTL_SEC", 1800);
  },
  // true = every video request also checks the login session is still alive (one indexed query).
  get STREAM_CHECK_SESSION() {
    return (process.env.STREAM_CHECK_SESSION || "").toLowerCase() === "true";
  },
  // A movie counts as watched when it reaches this percent (1..100).
  get PROGRESS_COMPLETE_PERCENT() {
    return Math.min(100, int("PROGRESS_COMPLETE_PERCENT", 90));
  },
  // No progress row is created before this many seconds (accidental clicks).
  get PROGRESS_MIN_SAVE_SEC() {
    return int("PROGRESS_MIN_SAVE_SEC", 10);
  },
  get CONTINUE_WATCHING_LIMIT() {
    return Math.min(50, int("CONTINUE_WATCHING_LIMIT", 20));
  },
  // Same profile + title inside this window counts as ONE view.
  get VIEW_DEDUPE_MIN() {
    return int("VIEW_DEDUPE_MIN", 30);
  },
  get PROGRESS_RATE_PER_MIN() {
    return int("PROGRESS_RATE_PER_MIN", 120);
  },

  // ---- Recommendations (Task 1) ----
  // Empty key = "AI off": the engine still works with the heuristic ranking.
  get GROQ_API_KEY() {
    return (process.env.GROQ_API_KEY || "").trim();
  },
  // Default is the model the old code used. Verify it against Groq's /models list before stage C.
  get GROQ_MODEL() {
    return (process.env.GROQ_MODEL || "").trim() || "openai/gpt-oss-120b";
  },
  get GROQ_TIMEOUT_MS() {
    return int("GROQ_TIMEOUT_MS", 6000);
  },
  get GROQ_COOLDOWN_SEC() {
    return int("GROQ_COOLDOWN_SEC", 60);
  },
  get REC_WEIGHT_AI() {
    return float("REC_WEIGHT_AI", 0.35);
  },
  get REC_WEIGHT_SIM() {
    return float("REC_WEIGHT_SIM", 0.3);
  },
  get REC_WEIGHT_POP() {
    return float("REC_WEIGHT_POP", 0.15);
  },
  get REC_WEIGHT_FB() {
    return float("REC_WEIGHT_FB", 0.2);
  },
  get REC_CANDIDATE_CAP() {
    return int("REC_CANDIDATE_CAP", 300);
  },
  get REC_AI_CANDIDATES() {
    return int("REC_AI_CANDIDATES", 40);
  },
  get REC_RESULT_CAP() {
    return int("REC_RESULT_CAP", 100);
  },
  get REC_CACHE_TTL_SEC() {
    return int("REC_CACHE_TTL_SEC", 600);
  },
  get REC_CACHE_MAX_ENTRIES() {
    return int("REC_CACHE_MAX_ENTRIES", 500);
  },
  get REC_AI_CACHE_TTL_SEC() {
    return int("REC_AI_CACHE_TTL_SEC", 1800);
  },
  get REC_HALF_LIFE_DAYS() {
    return int("REC_HALF_LIFE_DAYS", 30);
  },
  get REC_RATE_PER_MIN() {
    return int("REC_RATE_PER_MIN", 60);
  },
  get FEEDBACK_RATE_PER_MIN() {
    return int("FEEDBACK_RATE_PER_MIN", 60);
  },

  // ---- Subscriptions & billing (Task 4) ----
  // "simulated" = built-in fake gateway (default, no account needed). "razorpay" = Razorpay Test Mode.
  get PAYMENT_MODE() {
    return (process.env.PAYMENT_MODE || "simulated").trim().toLowerCase();
  },
  get RAZORPAY_KEY_ID() {
    return (process.env.RAZORPAY_KEY_ID || "").trim();
  },
  // Secrets: never log, never return in a response.
  get RAZORPAY_KEY_SECRET() {
    return (process.env.RAZORPAY_KEY_SECRET || "").trim();
  },
  // The secret typed into the Razorpay dashboard webhook form (NOT the key secret).
  get RAZORPAY_WEBHOOK_SECRET() {
    return (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
  },
  // The simulated gateway signs its own payloads with this. Fixed fallback is for development only.
  get SIMULATED_WEBHOOK_SECRET() {
    return (process.env.SIMULATED_WEBHOOK_SECRET || "").trim() || "dev-only-simulated-webhook-secret";
  },
  get hasExplicitSimulatedSecret() {
    return Boolean((process.env.SIMULATED_WEBHOOK_SECRET || "").trim());
  },
  get BILLING_GRACE_DAYS() {
    return Math.min(14, intOrZero("BILLING_GRACE_DAYS", 3));
  },
  get LEASE_TTL_SECONDS() {
    return int("LEASE_TTL_SECONDS", 75);
  },
  get LEASE_HEARTBEAT_SECONDS() {
    return int("LEASE_HEARTBEAT_SECONDS", 30);
  },
  // 0 turns the scheduler off (tests).
  get BILLING_SCHEDULER_INTERVAL_MS() {
    return intOrZero("BILLING_SCHEDULER_INTERVAL_MS", 300000);
  },
  // 0 turns scheduled reconciliation off.
  get RECONCILE_INTERVAL_HOURS() {
    return intOrZero("RECONCILE_INTERVAL_HOURS", 6);
  },
  get BILLING_CURRENCY() {
    return (process.env.BILLING_CURRENCY || "INR").trim().toUpperCase();
  },
  // ---- Admin dashboard (Task 6) ----
  // Day buckets in charts and date filters use this zone.
  get ANALYTICS_TZ() {
    return (process.env.ANALYTICS_TZ || "").trim() || "Asia/Kolkata";
  },
  // 0 = keep audit rows forever. scripts/migrate-task6.js creates a TTL index only when this is set.
  get AUDIT_RETENTION_DAYS() {
    return intOrZero("AUDIT_RETENTION_DAYS", 0);
  },
  // Only honored in simulated mode (see getBillingEnvProblems).
  get SIMULATED_AUTO_RENEW() {
    return this.PAYMENT_MODE === "simulated" && bool("SIMULATED_AUTO_RENEW", false);
  },
};

export const PAYMENT_MODES = Object.freeze(["simulated", "razorpay"]);

/*
| Billing config rules, as data. validateEnv() prints these and exits; tests call this directly
| (process.exit cannot be tested). `errors` stop the server, `warnings` are only printed.
*/
export const getBillingEnvProblems = () => {
  const errors = [];
  const warnings = [];
  const mode = env.PAYMENT_MODE;

  if (!PAYMENT_MODES.includes(mode)) {
    errors.push('PAYMENT_MODE must be "simulated" or "razorpay"');
  }

  // Hard stop: the brief says no real money. A live key never starts, whatever else is set.
  if (env.RAZORPAY_KEY_ID.startsWith("rzp_live_")) {
    errors.push("Live Razorpay keys are not allowed in this project (use an rzp_test_ key)");
  }

  if (mode === "razorpay") {
    if (!env.RAZORPAY_KEY_ID) {
      errors.push("RAZORPAY_KEY_ID is missing (PAYMENT_MODE=razorpay)");
    } else if (!env.RAZORPAY_KEY_ID.startsWith("rzp_test_") && !env.RAZORPAY_KEY_ID.startsWith("rzp_live_")) {
      errors.push("RAZORPAY_KEY_ID must start with rzp_test_");
    }
    if (!env.RAZORPAY_KEY_SECRET) errors.push("RAZORPAY_KEY_SECRET is missing (PAYMENT_MODE=razorpay)");
    if (!env.RAZORPAY_WEBHOOK_SECRET) errors.push("RAZORPAY_WEBHOOK_SECRET is missing (PAYMENT_MODE=razorpay)");
  }

  if (env.isProduction && mode === "simulated" && !env.hasExplicitSimulatedSecret) {
    errors.push("SIMULATED_WEBHOOK_SECRET must be set explicitly when NODE_ENV=production");
  }

  if (env.BILLING_CURRENCY !== "INR") errors.push("BILLING_CURRENCY must be INR");

  const rawGrace = process.env.BILLING_GRACE_DAYS;
  if (rawGrace !== undefined && rawGrace !== "") {
    const n = Number(rawGrace);
    if (!Number.isInteger(n) || n < 0 || n > 14) errors.push("BILLING_GRACE_DAYS must be an integer from 0 to 14");
  }

  if (env.LEASE_TTL_SECONDS <= 2 * env.LEASE_HEARTBEAT_SECONDS) {
    errors.push("LEASE_TTL_SECONDS must be greater than twice LEASE_HEARTBEAT_SECONDS");
  }

  if (mode === "razorpay" && bool("SIMULATED_AUTO_RENEW", false)) {
    warnings.push("SIMULATED_AUTO_RENEW is ignored when PAYMENT_MODE=razorpay");
  }

  return { errors, warnings };
};

export const getAdminEnvProblems = () => {
  const errors = [];
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: env.ANALYTICS_TZ });
  } catch {
    errors.push("ANALYTICS_TZ is not a valid time zone (example: Asia/Kolkata)");
  }
  if (env.isProduction) {
    const origins = (process.env.CLIENT_URL || "").split(",").map((o) => o.trim()).filter(Boolean);
    // Unset means CORS "*" in src/app.js, which must never reach production.
    if (!origins.length || origins.includes("*")) errors.push("CLIENT_URL must list the frontend origin(s) when NODE_ENV=production");
  }
  return errors;
};

export const validateEnv = () => {
  const problems = [];
  if (!env.MONGO_URI) problems.push("MONGO_URI is missing");
  if (!env.JWT_SECRET) problems.push("JWT_SECRET is missing");
  if (!env.SECURITY_TOKEN_SECRET) {
    problems.push("SECURITY_TOKEN_SECRET is missing");
  } else if (env.SECURITY_TOKEN_SECRET === env.JWT_SECRET) {
    problems.push("SECURITY_TOKEN_SECRET must be different from JWT_SECRET");
  }
  if (!env.STREAM_TOKEN_SECRET) {
    problems.push("STREAM_TOKEN_SECRET is missing");
  } else {
    if (env.STREAM_TOKEN_SECRET === env.JWT_SECRET || env.STREAM_TOKEN_SECRET === env.SECURITY_TOKEN_SECRET) {
      problems.push("STREAM_TOKEN_SECRET must be different from JWT_SECRET and SECURITY_TOKEN_SECRET");
    }
    if (env.STREAM_TOKEN_SECRET.length < 32) {
      problems.push("STREAM_TOKEN_SECRET must be at least 32 characters");
    }
  }
  if (!["smtp", "console"].includes(env.MAIL_TRANSPORT)) {
    problems.push('MAIL_TRANSPORT must be "smtp" or "console"');
  }
  if (env.MAIL_TRANSPORT === "smtp") {
    for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"]) {
      if (!process.env[key]) problems.push(`${key} is missing (MAIL_TRANSPORT=smtp)`);
    }
  }
  if (env.isProduction && env.JWT_SECRET && env.JWT_SECRET.length < 32) {
    problems.push("JWT_SECRET should be at least 32 characters in production");
  }
  // Warning only: the weights are normalized to sum 1 anyway (config/recommendation.js).
  const weightSum = env.REC_WEIGHT_AI + env.REC_WEIGHT_SIM + env.REC_WEIGHT_POP + env.REC_WEIGHT_FB;
  if (Math.abs(weightSum - 1) > 1e-9) {
    console.warn(`[rec] REC_WEIGHT_* sum to ${weightSum}, not 1. They will be normalized.`);
  }
  problems.push(...getAdminEnvProblems());
  const billing = getBillingEnvProblems();
  problems.push(...billing.errors);
  for (const warning of billing.warnings) console.warn(`[billing] ${warning}`);
  if (problems.length) {
    console.error(
      `Invalid environment:\n - ${problems.join("\n - ")}\nCopy .env.example to .env and fill it in.`,
    );
    process.exit(1);
  }
};
