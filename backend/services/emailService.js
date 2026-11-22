import EmailLog from "../models/EmailLog.js";
import { sendMail } from "../utils/mailer.js";
import { renderTemplate } from "./emailTemplates/index.js";
import { EMAIL_MAX_ATTEMPTS, EMAIL_STUCK_MIN } from "../config/constants.js";

// Reliable outbox:
//   queueEmail()  -> inserts an EmailLog row (unique dedupeKey), kicks off sending WITHOUT awaiting
//   processEmail() -> claims the row atomically, renders, sends, retries with backoff
//   retry worker  -> every 60s picks up pending/failed rows that are due
//
// Everything that touches storage / transport / clock is injectable (createEmailService),
// so the dedupe, backoff and claiming logic is unit-tested without MongoDB or SMTP.

// attempts 1 -> 2 min, 2 -> 4, 3 -> 8, 4 -> 16 ... capped at 60 min
export const backoffMs = (attempts) => Math.min(2 ** attempts, 60) * 60 * 1000;

const isDuplicateKey = (error) => error?.code === 11000;

export const mongoStore = {
  insert: (doc) => EmailLog.create(doc),
  claim: (id, now) =>
    EmailLog.findOneAndUpdate(
      { _id: id, status: { $in: ["pending", "failed"] } },
      { $set: { status: "sending", sendingAt: now } },
      { new: true },
    ).lean(),
  markSent: (id, now) =>
    EmailLog.updateOne(
      { _id: id },
      // payload cleared: do not keep a live signed link around after delivery
      { $set: { status: "sent", sentAt: now, lastError: "", payload: {}, sendingAt: null } },
    ),
  markFailed: (id, fields) => EmailLog.updateOne({ _id: id }, { $set: { ...fields, sendingAt: null } }),
  findDue: (now, limit) =>
    EmailLog.find({ status: { $in: ["pending", "failed"] }, nextAttemptAt: { $lte: now } })
      .sort({ nextAttemptAt: 1 })
      .limit(limit)
      .select("_id")
      .lean(),
  resetStuck: (olderThan, now) =>
    EmailLog.updateMany(
      { status: "sending", sendingAt: { $lte: olderThan } },
      { $set: { status: "failed", nextAttemptAt: now, sendingAt: null } },
    ),
};

export const createEmailService = ({
  store = mongoStore,
  send = sendMail,
  render = renderTemplate,
  now = () => new Date(),
  log = console,
} = {}) => {
  let timer = null;

  const processEmail = async (id) => {
    const row = await store.claim(id, now());
    if (!row) return "skipped"; // already claimed by another tick, or already sent

    try {
      const message = render(row.template, row.payload || {});
      await send({ to: row.to, template: row.template, ...message });
      await store.markSent(row._id, now());
      return "sent";
    } catch (error) {
      const attempts = (row.attempts || 0) + 1;
      const dead = attempts >= EMAIL_MAX_ATTEMPTS;
      await store.markFailed(row._id, {
        status: dead ? "dead" : "failed",
        attempts,
        lastError: String(error?.message || error).slice(0, 300),
        nextAttemptAt: new Date(now().getTime() + backoffMs(attempts)),
      });
      log.warn(
        `[mail] ${row.template} to ${row.to} failed (attempt ${attempts}/${EMAIL_MAX_ATTEMPTS})${dead ? ", giving up" : ""}: ${error?.message}`,
      );
      return dead ? "dead" : "failed";
    }
  };

  // Never throws and never makes the caller wait for the actual send.
  const queueEmail = async ({ to, template, data = {}, dedupeKey }) => {
    let row;
    try {
      row = await store.insert({
        to,
        template,
        payload: data,
        dedupeKey: dedupeKey || undefined,
        status: "pending",
        nextAttemptAt: now(),
      });
    } catch (error) {
      if (isDuplicateKey(error)) return null; // already queued/sent: this is how dedupe works
      log.error(`[mail] could not queue ${template}: ${error?.message}`);
      return null;
    }
    // fire and forget
    processEmail(row._id).catch((error) => log.error(`[mail] send crashed: ${error?.message}`));
    return row;
  };

  const runRetryTick = async (limit = 20) => {
    const current = now();
    await store.resetStuck(new Date(current.getTime() - EMAIL_STUCK_MIN * 60 * 1000), current);
    const due = await store.findDue(current, limit);
    const results = [];
    for (const row of due) results.push(await processEmail(row._id));
    return results;
  };

  const startRetryWorker = (intervalMs = 60 * 1000) => {
    if (timer) return;
    timer = setInterval(() => {
      runRetryTick().catch((error) => log.error(`[mail] retry tick failed: ${error?.message}`));
    }, intervalMs);
    timer.unref?.();
  };

  const stopRetryWorker = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  return { queueEmail, processEmail, runRetryTick, startRetryWorker, stopRetryWorker };
};

const defaultService = createEmailService();
export const { queueEmail, processEmail, runRetryTick, startRetryWorker, stopRetryWorker } =
  defaultService;
export default defaultService;
