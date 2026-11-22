import test from "node:test";
import assert from "node:assert/strict";
import { computeLockState } from "../services/loginAttemptService.js";

const MIN = 60_000;
const now = new Date("2026-11-20T10:00:00Z");
const ago = (min) => new Date(now.getTime() - min * MIN);
const cfg = { ip: "1.1.1.1", maxFailures: 5, windowMin: 15, lockMin: 15 };
const fail = (min, ip = "1.1.1.1", reason = "bad_password") => ({ success: false, reason, ip, at: ago(min) });
const ok = (min, ip = "1.1.1.1") => ({ success: true, reason: null, ip, at: ago(min) });

test("4 failures: not locked", () => {
  const r = computeLockState([fail(1), fail(2), fail(3), fail(4)], now, cfg);
  assert.equal(r.locked, false);
  assert.equal(r.failures, 4);
});

test("5 failures: locked, retryAfter counts down from the last failure + 15 min", () => {
  const r = computeLockState([fail(1), fail(2), fail(3), fail(4), fail(5)], now, cfg);
  assert.equal(r.locked, true);
  assert.equal(r.reason, "pair");
  assert.equal(r.retryAfterSec, 14 * 60); // last failure 1 min ago -> 14 min left
});

test("a success resets the counter", () => {
  const attempts = [fail(1), fail(2), ok(3), fail(4), fail(5), fail(6), fail(7), fail(8)];
  assert.equal(computeLockState(attempts, now, cfg).locked, false);
});

test("window expiry unlocks: failures older than the lock window don't count", () => {
  const attempts = [fail(16), fail(17), fail(18), fail(19), fail(20)];
  assert.equal(computeLockState(attempts, now, cfg).locked, false);
});

test("lock ends 15 min after the LAST failure", () => {
  const attempts = [fail(14), fail(14), fail(14), fail(14), fail(14)]; // all within window
  assert.equal(computeLockState(attempts, now, cfg).locked, true);
  const later = new Date(now.getTime() + 2 * MIN); // last failure now 16 min ago
  assert.equal(computeLockState(attempts, later, cfg).locked, false);
});

test("failures from ANOTHER ip do not lock this ip (attacker can't lock the owner out)", () => {
  const attempts = [1, 2, 3, 4, 5, 6].map((m) => fail(m, "9.9.9.9"));
  assert.equal(computeLockState(attempts, now, cfg).locked, false);
});

test("per-email cap: 20 failures across many IPs lock the email everywhere", () => {
  const attempts = Array.from({ length: 20 }, (_, i) => fail(i + 1, `9.9.9.${i}`));
  const r = computeLockState(attempts, now, cfg);
  assert.equal(r.locked, true);
  assert.equal(r.reason, "email");
});

test("'locked' attempts are recorded but never extend the lock", () => {
  const attempts = [fail(14), fail(14), fail(14), fail(14), fail(14),
    ...Array.from({ length: 10 }, () => ({ success: false, reason: "locked", ip: "1.1.1.1", at: ago(1) }))];
  const later = new Date(now.getTime() + 2 * MIN);
  assert.equal(computeLockState(attempts, later, cfg).locked, false);
});

test("no attempts: not locked", () => {
  assert.deepEqual(computeLockState([], now, cfg), { locked: false, reason: null, failures: 0, retryAfterSec: 0 });
});
