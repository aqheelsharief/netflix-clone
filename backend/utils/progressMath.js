import HttpError from "./HttpError.js";

// Pure helpers for watch progress. No DB, no clock (pass `now`), so they are easy to test.

export const MAX_DURATION_SEC = 24 * 60 * 60;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const bad = (message) => new HttpError(400, message, "VALIDATION_ERROR");

// Validates what the player sent and computes what we store.
// positionSec must be a real number >= 0 (negative, NaN, strings are rejected, not "fixed").
// A position past the end is clamped to the end: seeking to the very last frame is normal.
export const computeProgress = ({ positionSec, durationSec }, { completePercent }) => {
  if (typeof positionSec !== "number" || !Number.isFinite(positionSec) || positionSec < 0) {
    throw bad("positionSec must be a number of seconds, 0 or more");
  }
  if (
    typeof durationSec !== "number" ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    durationSec > MAX_DURATION_SEC
  ) {
    throw bad("durationSec must be a number of seconds greater than 0 and at most 24 hours");
  }

  const position = Math.min(positionSec, durationSec);
  const exactPercent = (position / durationSec) * 100;

  return {
    positionSec: Math.round(position * 100) / 100,
    durationSec: Math.round(durationSec * 100) / 100,
    percent: Math.round(exactPercent * 100) / 100,
    // Compared on the exact value, so 89.996% is not "completed" just because it rounds to 90.00.
    completed: exactPercent >= completePercent,
  };
};

// The client's clock decides the ORDER of saves, but never the future:
// missing/invalid -> now, later than now -> now, older than 7 days -> 7 days ago.
export const normalizeClientTs = (raw, now = new Date()) => {
  const nowMs = now.getTime();
  const ms = typeof raw === "number" ? raw : typeof raw === "string" ? Date.parse(raw) : NaN;
  if (!Number.isFinite(ms)) return new Date(nowMs);
  return new Date(Math.min(nowMs, Math.max(nowMs - SEVEN_DAYS_MS, ms)));
};

// Latest write wins: a save is applied unless a NEWER one is already stored.
// Equal timestamps apply (same client saving twice in the same millisecond).
export const shouldApply = (existingClientTs, incomingClientTs) => {
  if (existingClientTs === null || existingClientTs === undefined) return true;
  return new Date(incomingClientTs).getTime() >= new Date(existingClientTs).getTime();
};
