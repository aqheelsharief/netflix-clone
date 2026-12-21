/*
  Billing background jobs (doc 4, Stage 3).

  startBillingJobs(container, { logger, config, random }) -> async stop()

  Single-instance assumption: run ONE server process. Two instances would run every job twice
  (all writes are idempotent, so that is wasteful, not corrupting).

  Rules: chained setTimeout (never setInterval), +10% jitter, every timer unref()'d, a job never
  crashes the process, stop() clears timers and waits for any run already in flight.
  BILLING_SCHEDULER_INTERVAL_MS=0 turns everything off.
*/
import { env as appEnv } from "../config/env.js";
import { buildBillingEmail } from "../services/billing/billingEmails.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

const noop = async () => {};

export const startBillingJobs = (container, { logger = console, config = appEnv, random = Math.random } = {}) => {
  const baseInterval = Number(config.BILLING_SCHEDULER_INTERVAL_MS) || 0;
  if (baseInterval <= 0) {
    logger.log?.(JSON.stringify({ job: "billing_jobs", status: "disabled" }));
    return noop;
  }

  let stopped = false;
  const timers = new Set();
  const inFlight = new Set();

  // ---- job bodies: each returns { checked, changed, errors } ----
  const maintenance = async () => {
    const r = await container.maintenance.runSweeps();
    return { checked: r.actions ?? 0, changed: (r.applied ?? 0) + (r.renewed ?? 0), errors: r.errors ?? 0 };
  };

  const webhookRetry = async () => {
    const r = await container.webhookService.retryStale();
    return { checked: r.found ?? 0, changed: r.processed ?? 0, errors: r.failed ?? 0 };
  };

  const reminders = async () => {
    const due = await container.maintenance.findRenewalReminders({ daysBefore: 3 });
    let changed = 0;
    let errors = 0;
    for (const item of due) {
      try {
        const user = await container.users.findById(item.userId);
        if (!user?.email) continue;
        const plan = await container.plans.findByCode(item.planCode);
        const sub = { _id: item.subscriptionId, userId: item.userId, planCode: item.planCode, priceSnapshotPaise: item.pricePaise, currentPeriodEnd: item.periodEnd };
        const message = buildBillingEmail("renewal_reminder", { user, sub, plan, at: container.now(), clientUrl: config.CLIENT_URL });
        const queued = await container.queueEmail({ to: user.email, ...message });
        if (queued) changed += 1; // null = this reminder was already queued for this period
      } catch {
        errors += 1;
      }
    }
    return { checked: due.length, changed, errors };
  };

  const reconcile = async () => {
    const r = await container.reconciliation.runOnce();
    if (r === "already_running") return { checked: 0, changed: 0, errors: 0 };
    return { checked: r.checked ?? 0, changed: (r.fixed?.length ?? 0), errors: r.errors ?? 0 };
  };

  const jobs = [
    { name: "maintenance", run: maintenance, first: 10 * SECOND, every: baseInterval },
    { name: "webhook_retry", run: webhookRetry, first: 20 * SECOND, every: MINUTE },
    { name: "renewal_reminders", run: reminders, first: MINUTE, every: HOUR },
  ];
  if (config.PAYMENT_MODE === "razorpay") {
    const hours = Number(config.RECONCILE_INTERVAL_HOURS) || 0;
    if (hours > 0) jobs.push({ name: "reconciliation", run: reconcile, first: 2 * MINUTE, every: hours * HOUR });
  }

  const jitter = (ms) => Math.round(ms * (1 + 0.1 * random()));

  const schedule = (job, delay) => {
    if (stopped) return;
    const timer = setTimeout(async () => {
      timers.delete(timer);
      if (stopped) return;
      const run = execute(job);
      inFlight.add(run);
      try {
        await run;
      } finally {
        inFlight.delete(run);
        schedule(job, jitter(job.every)); // reschedule only after the run ended: no overlap
      }
    }, delay);
    timer.unref?.();
    timers.add(timer);
  };

  // One JSON line per run. Never throws, never logs per-subscription detail or error payloads.
  const execute = async (job) => {
    const started = Date.now();
    let result = { checked: 0, changed: 0, errors: 1 };
    try {
      result = await job.run();
    } catch (error) {
      logger.error?.(JSON.stringify({ job: job.name, error: String(error?.message ?? "failed").slice(0, 200) }));
    }
    logger.log?.(JSON.stringify({ job: job.name, durationMs: Date.now() - started, ...result }));
  };

  for (const job of jobs) schedule(job, jitter(job.first));

  return async () => {
    stopped = true;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    await Promise.allSettled([...inFlight]);
  };
};
