import test from "node:test";
import assert from "node:assert/strict";
import { env, getBillingEnvProblems } from "../config/env.js";
import { ERROR_CODES, SUBSCRIPTION_STATUS, PAYMENT_STATUS, PLAN_CODES, QUALITY_LADDER } from "../config/constants.js";

const KEYS = [
  "PAYMENT_MODE", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "SIMULATED_WEBHOOK_SECRET",
  "BILLING_GRACE_DAYS", "LEASE_TTL_SECONDS", "LEASE_HEARTBEAT_SECONDS", "BILLING_SCHEDULER_INTERVAL_MS",
  "RECONCILE_INTERVAL_HOURS", "BILLING_CURRENCY", "SIMULATED_AUTO_RENEW", "NODE_ENV",
];

// Run a function with a clean billing environment, then restore whatever was there.
const withEnv = (vars, fn) => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, vars);
  try {
    return fn();
  } finally {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
};

test("defaults: simulated mode, 3 grace days, 75 s lease, no problems", () => {
  withEnv({}, () => {
    assert.equal(env.PAYMENT_MODE, "simulated");
    assert.equal(env.BILLING_GRACE_DAYS, 3);
    assert.equal(env.LEASE_TTL_SECONDS, 75);
    assert.equal(env.LEASE_HEARTBEAT_SECONDS, 30);
    assert.equal(env.BILLING_SCHEDULER_INTERVAL_MS, 300000);
    assert.equal(env.RECONCILE_INTERVAL_HOURS, 6);
    assert.equal(env.BILLING_CURRENCY, "INR");
    assert.equal(env.SIMULATED_AUTO_RENEW, false);
    assert.deepEqual(getBillingEnvProblems(), { errors: [], warnings: [] });
  });
});

test("unknown PAYMENT_MODE is an error", () => {
  withEnv({ PAYMENT_MODE: "stripe" }, () => {
    assert.match(getBillingEnvProblems().errors.join("|"), /PAYMENT_MODE must be/);
  });
});

test("a rzp_live_ key stops the server in EVERY mode", () => {
  for (const PAYMENT_MODE of ["razorpay", "simulated"]) {
    withEnv(
      { PAYMENT_MODE, RAZORPAY_KEY_ID: "rzp_live_abc", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" },
      () => {
        assert.match(getBillingEnvProblems().errors.join("|"), /Live Razorpay keys are not allowed/);
      },
    );
  }
});

test("razorpay mode needs key id, key secret and webhook secret", () => {
  withEnv({ PAYMENT_MODE: "razorpay" }, () => {
    const errors = getBillingEnvProblems().errors.join("|");
    assert.match(errors, /RAZORPAY_KEY_ID is missing/);
    assert.match(errors, /RAZORPAY_KEY_SECRET is missing/);
    assert.match(errors, /RAZORPAY_WEBHOOK_SECRET is missing/);
  });
  withEnv(
    { PAYMENT_MODE: "razorpay", RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" },
    () => assert.deepEqual(getBillingEnvProblems().errors, []),
  );
});

test("razorpay key id must start with rzp_test_", () => {
  withEnv(
    { PAYMENT_MODE: "razorpay", RAZORPAY_KEY_ID: "abc123", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" },
    () => assert.match(getBillingEnvProblems().errors.join("|"), /must start with rzp_test_/),
  );
});

test("simulated mode needs no Razorpay variables", () => {
  withEnv({ PAYMENT_MODE: "simulated" }, () => assert.deepEqual(getBillingEnvProblems().errors, []));
});

test("production + simulated requires an explicit SIMULATED_WEBHOOK_SECRET", () => {
  withEnv({ NODE_ENV: "production" }, () => {
    assert.match(getBillingEnvProblems().errors.join("|"), /SIMULATED_WEBHOOK_SECRET must be set/);
  });
  withEnv({ NODE_ENV: "production", SIMULATED_WEBHOOK_SECRET: "x".repeat(32) }, () => {
    assert.deepEqual(getBillingEnvProblems().errors, []);
  });
});

test("BILLING_GRACE_DAYS: 0 and 14 ok; 15, -1, 2.5 and text are errors", () => {
  for (const ok of ["0", "14", "3"]) {
    withEnv({ BILLING_GRACE_DAYS: ok }, () => {
      assert.deepEqual(getBillingEnvProblems().errors, [], ok);
      assert.equal(env.BILLING_GRACE_DAYS, Number(ok));
    });
  }
  for (const bad of ["15", "-1", "2.5", "abc"]) {
    withEnv({ BILLING_GRACE_DAYS: bad }, () => {
      assert.match(getBillingEnvProblems().errors.join("|"), /BILLING_GRACE_DAYS/, bad);
    });
  }
});

test("LEASE_TTL_SECONDS must be more than twice the heartbeat", () => {
  withEnv({ LEASE_TTL_SECONDS: "60", LEASE_HEARTBEAT_SECONDS: "30" }, () => {
    assert.match(getBillingEnvProblems().errors.join("|"), /LEASE_TTL_SECONDS/);
  });
  withEnv({ LEASE_TTL_SECONDS: "61", LEASE_HEARTBEAT_SECONDS: "30" }, () => {
    assert.deepEqual(getBillingEnvProblems().errors, []);
  });
});

test("scheduler and reconcile intervals accept 0 (= off)", () => {
  withEnv({ BILLING_SCHEDULER_INTERVAL_MS: "0", RECONCILE_INTERVAL_HOURS: "0" }, () => {
    assert.equal(env.BILLING_SCHEDULER_INTERVAL_MS, 0);
    assert.equal(env.RECONCILE_INTERVAL_HOURS, 0);
  });
});

test("only INR is accepted", () => {
  withEnv({ BILLING_CURRENCY: "usd" }, () => {
    assert.match(getBillingEnvProblems().errors.join("|"), /BILLING_CURRENCY must be INR/);
  });
});

test("SIMULATED_AUTO_RENEW only works in simulated mode, warns in razorpay mode", () => {
  withEnv({ SIMULATED_AUTO_RENEW: "true" }, () => assert.equal(env.SIMULATED_AUTO_RENEW, true));
  withEnv(
    {
      PAYMENT_MODE: "razorpay",
      SIMULATED_AUTO_RENEW: "true",
      RAZORPAY_KEY_ID: "rzp_test_a",
      RAZORPAY_KEY_SECRET: "s",
      RAZORPAY_WEBHOOK_SECRET: "w",
    },
    () => {
      assert.equal(env.SIMULATED_AUTO_RENEW, false);
      const { errors, warnings } = getBillingEnvProblems();
      assert.deepEqual(errors, []);
      assert.match(warnings.join("|"), /SIMULATED_AUTO_RENEW is ignored/);
    },
  );
});

test("error codes: billing codes exist with the documented HTTP statuses", () => {
  assert.equal(ERROR_CODES.SUBSCRIPTION_REQUIRED, 402);
  assert.equal(ERROR_CODES.STREAM_LIMIT_REACHED, 409);
  assert.equal(ERROR_CODES.PLAN_NOT_FOUND, 404);
  assert.equal(ERROR_CODES.SUBSCRIPTION_ALREADY_ACTIVE, 409);
  assert.equal(ERROR_CODES.NO_ACTIVE_SUBSCRIPTION, 404);
  assert.equal(ERROR_CODES.INVALID_PLAN_CHANGE, 400);
  assert.equal(ERROR_CODES.PAYMENT_SIGNATURE_INVALID, 400);
  assert.equal(ERROR_CODES.WEBHOOK_SIGNATURE_INVALID, 400);
  assert.equal(ERROR_CODES.PAYMENT_PROVIDER_ERROR, 502);
  assert.equal(ERROR_CODES.QUALITY_NOT_ALLOWED, 403);
  assert.equal(ERROR_CODES.STREAM_LEASE_EXPIRED, 403);
});

test("billing constants are frozen and complete", () => {
  assert.deepEqual(Object.values(SUBSCRIPTION_STATUS), ["incomplete", "active", "past_due", "canceled", "expired"]);
  assert.deepEqual(Object.values(PAYMENT_STATUS), ["created", "authorized", "captured", "failed", "refunded"]);
  assert.deepEqual(Object.values(PLAN_CODES), ["basic", "standard", "premium"]);
  assert.deepEqual([...QUALITY_LADDER], [480, 720, 1080]);
  assert.ok(Object.isFrozen(SUBSCRIPTION_STATUS) && Object.isFrozen(PAYMENT_STATUS) && Object.isFrozen(QUALITY_LADDER));
});
