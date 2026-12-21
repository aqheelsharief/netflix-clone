import test, { mock } from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
process.env.STREAM_TOKEN_SECRET = "t".repeat(40);

const { startBillingJobs } = await import("../jobs/billingJobs.js");
const { buildBillingHarness } = await import("./helpers/billingFakes.js");

const S = 1000;
const MIN = 60 * S;
const HOUR = 60 * MIN;
const noJitter = () => 0; // jitter factor 1.0 → exact delays
const makeLogger = () => {
  const out = { lines: [], errors: [] };
  return { log: (l) => out.lines.push(l), error: (l) => out.errors.push(l), out };
};
const cfg = (over = {}) => ({ BILLING_SCHEDULER_INTERVAL_MS: 5 * MIN, RECONCILE_INTERVAL_HOURS: 6, PAYMENT_MODE: "simulated", CLIENT_URL: "http://localhost:3000", ...over });

// counting fake container
const fakeContainer = (over = {}) => {
  const calls = { sweep: 0, retry: 0, reminders: 0, reconcile: 0 };
  const container = {
    now: () => new Date(),
    maintenance: {
      runSweeps: async () => { calls.sweep += 1; return { actions: 1, applied: 1, renewed: 0, errors: 0 }; },
      findRenewalReminders: async () => { calls.reminders += 1; return []; },
    },
    webhookService: { retryStale: async () => { calls.retry += 1; return { found: 0, processed: 0, failed: 0, skipped: 0 }; } },
    reconciliation: { runOnce: async () => { calls.reconcile += 1; return { checked: 2, fixed: [], flagged: [], errors: 0 }; } },
    users: {}, plans: {}, queueEmail: async () => null,
    ...over,
  };
  return { container, calls };
};
const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
const tick = async (ms) => { mock.timers.tick(ms); await flush(); };

test("interval 0 schedules nothing", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { container, calls } = fakeContainer();
    const stop = startBillingJobs(container, { logger: makeLogger(), config: cfg({ BILLING_SCHEDULER_INTERVAL_MS: 0 }), random: noJitter });
    await tick(24 * HOUR);
    assert.deepEqual(calls, { sweep: 0, retry: 0, reminders: 0, reconcile: 0 });
    await stop();
  } finally { mock.timers.reset(); }
});

test("each job fires at its first-run delay, then every interval, not before", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { container, calls } = fakeContainer();
    const stop = startBillingJobs(container, { logger: makeLogger(), config: cfg(), random: noJitter });
    await tick(9 * S);
    assert.equal(calls.sweep, 0);
    await tick(1 * S); // 10 s
    assert.equal(calls.sweep, 1);
    assert.equal(calls.retry, 0);
    await tick(10 * S); // 20 s
    assert.equal(calls.retry, 1);
    await tick(40 * S); // 60 s
    assert.equal(calls.reminders, 1);
    await tick(250 * S - 1); // now 5:09.999; sweep next due at 5:10
    assert.equal(calls.sweep, 1);
    await tick(1);
    assert.equal(calls.sweep, 2);
    assert.ok(calls.retry >= 2, `retry ran ${calls.retry}`); // chained: re-armed after each run
    await stop();
  } finally { mock.timers.reset(); }
});

test("reconciliation is not scheduled in simulated mode, and runs after 2 min in razorpay mode", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const a = fakeContainer();
    const stopA = startBillingJobs(a.container, { logger: makeLogger(), config: cfg(), random: noJitter });
    await tick(7 * HOUR);
    assert.equal(a.calls.reconcile, 0);
    await stopA();

    const b = fakeContainer();
    const stopB = startBillingJobs(b.container, { logger: makeLogger(), config: cfg({ PAYMENT_MODE: "razorpay" }), random: noJitter });
    await tick(2 * MIN - 1);
    assert.equal(b.calls.reconcile, 0);
    await tick(1);
    assert.equal(b.calls.reconcile, 1);
    await tick(6 * HOUR);
    assert.equal(b.calls.reconcile, 2);
    await stopB();
  } finally { mock.timers.reset(); }
});

test("a throwing job is logged and rescheduled; other jobs are unaffected; no payload in log", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const logger = makeLogger();
    let n = 0;
    const { container, calls } = fakeContainer({
      maintenance: {
        runSweeps: async () => { n += 1; throw new Error("boom secret=abc123"); },
        findRenewalReminders: async () => [],
      },
    });
    const stop = startBillingJobs(container, { logger, config: cfg(), random: noJitter });
    await tick(10 * S);
    assert.equal(n, 1);
    await tick(5 * MIN);
    assert.equal(n, 2, "rescheduled after failure");
    assert.ok(calls.retry >= 1, "other job still ran");
    assert.ok(logger.out.errors.length >= 2);
    const summary = logger.out.lines.map((l) => JSON.parse(l)).find((l) => l.job === "maintenance");
    assert.equal(summary.errors, 1);
    assert.deepEqual(Object.keys(summary).sort(), ["changed", "checked", "durationMs", "errors", "job"]);
    await stop();
  } finally { mock.timers.reset(); }
});

test("a slow run never overlaps itself", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let running = 0;
    let maxRunning = 0;
    let starts = 0;
    let release;
    const { container } = fakeContainer({
      maintenance: {
        runSweeps: () => { starts += 1; running += 1; maxRunning = Math.max(maxRunning, running); return new Promise((resolve) => { release = () => { running -= 1; resolve({ actions: 0, applied: 0, renewed: 0, errors: 0 }); }; }); },
        findRenewalReminders: async () => [],
      },
    });
    const stop = startBillingJobs(container, { logger: makeLogger(), config: cfg(), random: noJitter });
    await tick(10 * S);
    assert.equal(starts, 1);
    await tick(30 * MIN); // way past several intervals, still in flight
    assert.equal(starts, 1);
    release();
    await flush();
    await tick(5 * MIN);
    assert.equal(starts, 2);
    assert.equal(maxRunning, 1);
    release();
    await stop();
  } finally { mock.timers.reset(); }
});

test("stop() clears timers and resolves only after the in-flight run ends", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let release;
    let finished = false;
    const { container, calls } = fakeContainer({
      maintenance: {
        runSweeps: () => new Promise((resolve) => { release = () => { finished = true; resolve({ actions: 0, applied: 0, renewed: 0, errors: 0 }); }; }),
        findRenewalReminders: async () => [],
      },
    });
    const stop = startBillingJobs(container, { logger: makeLogger(), config: cfg(), random: noJitter });
    await tick(10 * S);
    let stopped = false;
    const stopping = stop().then(() => { stopped = true; });
    await flush();
    assert.equal(stopped, false, "must wait for the running job");
    release();
    await stopping;
    assert.equal(finished, true);
    const before = { ...calls };
    await tick(24 * HOUR);
    assert.deepEqual(calls, before, "nothing runs after stop()");
  } finally { mock.timers.reset(); }
});

test("timers are unref'd and chained (no setInterval)", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../jobs/billingJobs.js", import.meta.url), "utf8");
  assert.ok(!/setInterval/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")));
  assert.ok(/unref\?\.\(\)/.test(src));
  const app = fs.readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.ok(!/billingJobs/.test(app), "app.js must never import the jobs");
});

test("reminders: one email per eligible subscription, none when cancelling, second pass adds nothing", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const h = await buildBillingHarness();
    const at = h.clock.now();
    const row = (userId, extra = {}) => h.subscriptions.insert({
      userId, planCode: "standard", priceSnapshotPaise: 29900, status: "active", isLive: true, provider: "simulated",
      currentPeriodStart: new Date(at.getTime() - 28 * 86400000), currentPeriodEnd: new Date(at.getTime() + 2 * 86400000),
      cancelAtPeriodEnd: false, ...extra,
    });
    await row("u1");
    await row("u2", { cancelAtPeriodEnd: true });
    const container = { now: h.clock.now, maintenance: h.maintenance, webhookService: h.webhookService, reconciliation: h.reconciliation, users: h.users, plans: h.plans, queueEmail: h.queueEmail };
    const logger = makeLogger();
    const stop = startBillingJobs(container, { logger, config: cfg(), random: noJitter });
    await tick(MIN);
    const sent = () => h.queueEmail.sent.filter((m) => m.template === "billing_renewal_reminder");
    assert.equal(sent().length, 1);
    assert.equal(sent()[0].to, "asha@example.com");
    await tick(HOUR); // second pass: same period → same dedupe key → nothing new
    assert.equal(sent().length, 1);
    const line = logger.out.lines.map((l) => JSON.parse(l)).find((l) => l.job === "renewal_reminders" && l.changed === 1);
    assert.ok(line);
    await stop();
  } finally { mock.timers.reset(); }
});
