import test from "node:test";
import assert from "node:assert/strict";
import { computeProgress, normalizeClientTs, shouldApply, MAX_DURATION_SEC } from "../utils/progressMath.js";

const cfg = { completePercent: 90 };
const compute = (positionSec, durationSec) => computeProgress({ positionSec, durationSec }, cfg);
const rejects = (positionSec, durationSec) =>
  assert.throws(() => compute(positionSec, durationSec), { status: 400, code: "VALIDATION_ERROR" });

test("normal progress: percent is computed, not completed", () => {
  assert.deepEqual(compute(120, 600), { positionSec: 120, durationSec: 600, percent: 20, completed: false });
});

test("completed flips exactly at the threshold, judged on the exact value", () => {
  assert.equal(compute(539.9, 600).completed, false); // 89.98%
  assert.equal(compute(540, 600).completed, true); // 90.00%
  assert.equal(compute(539.99, 600).percent, 90); // rounds to 90.00 ...
  assert.equal(compute(539.99, 600).completed, false); // ... but is NOT completed
});

test("threshold is configurable", () => {
  assert.equal(computeProgress({ positionSec: 300, durationSec: 600 }, { completePercent: 50 }).completed, true);
  assert.equal(computeProgress({ positionSec: 299, durationSec: 600 }, { completePercent: 50 }).completed, false);
  assert.equal(computeProgress({ positionSec: 600, durationSec: 600 }, { completePercent: 100 }).completed, true);
});

test("position past the end is clamped to the end", () => {
  assert.deepEqual(compute(9999, 600), { positionSec: 600, durationSec: 600, percent: 100, completed: true });
});

test("position 0 is allowed", () => {
  assert.equal(compute(0, 600).percent, 0);
});

test("bad positions are rejected, not silently fixed", () => {
  rejects(-1, 600);
  rejects(NaN, 600);
  rejects(Infinity, 600);
  rejects("120", 600);
  rejects(null, 600);
  rejects(undefined, 600);
});

test("bad durations are rejected", () => {
  rejects(10, 0);
  rejects(10, -5);
  rejects(10, NaN);
  rejects(10, Infinity);
  rejects(10, "600");
  rejects(10, MAX_DURATION_SEC + 1);
  assert.doesNotThrow(() => compute(10, MAX_DURATION_SEC));
});

test("values are rounded to 2 decimals", () => {
  const r = compute(10.123456, 100.987654);
  assert.equal(r.positionSec, 10.12);
  assert.equal(r.durationSec, 100.99);
});

const NOW = new Date("2026-11-22T10:00:00Z");

test("clientTs: missing or garbage means now", () => {
  for (const raw of [undefined, null, "", "not a date", NaN, {}]) {
    assert.equal(normalizeClientTs(raw, NOW).getTime(), NOW.getTime());
  }
});

test("clientTs: accepts ms numbers and ISO strings", () => {
  const ms = NOW.getTime() - 5000;
  assert.equal(normalizeClientTs(ms, NOW).getTime(), ms);
  assert.equal(normalizeClientTs(new Date(ms).toISOString(), NOW).getTime(), ms);
});

test("clientTs: the future is clamped to now (a fast clock cannot win forever)", () => {
  assert.equal(normalizeClientTs(NOW.getTime() + 3600_000, NOW).getTime(), NOW.getTime());
});

test("clientTs: older than 7 days is clamped to 7 days ago", () => {
  const sevenDays = 7 * 24 * 3600 * 1000;
  assert.equal(normalizeClientTs(NOW.getTime() - 30 * 24 * 3600 * 1000, NOW).getTime(), NOW.getTime() - sevenDays);
});

test("shouldApply: latest wins, equal applies, nothing stored applies", () => {
  const t = (ms) => new Date(1_700_000_000_000 + ms);
  assert.equal(shouldApply(null, t(0)), true);
  assert.equal(shouldApply(undefined, t(0)), true);
  assert.equal(shouldApply(t(100), t(200)), true);
  assert.equal(shouldApply(t(100), t(100)), true);
  assert.equal(shouldApply(t(200), t(100)), false);
});
