// One place for environment config.
// `env` reads process.env lazily (getters), so it works no matter when dotenv ran
// and tests can set variables before using it. Call validateEnv() once at startup.

const int = (name, fallback) => {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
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
  if (problems.length) {
    console.error(
      `Invalid environment:\n - ${problems.join("\n - ")}\nCopy .env.example to .env and fill it in.`,
    );
    process.exit(1);
  }
};
