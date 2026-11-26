import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { saveProgress } = await import("../services/progressService.js");

// In-memory store with the same interface as mongoProgressStore (+ findStatus).
const makeStore = () => {
  let row = null;
  return {
    get row() { return row; },
    findStatus: async () => (row ? { completed: row.completed } : null),
    updateIfNotNewer: async (key, fields) => (row ? (row = { ...row, ...fields }) : null),
    find: async () => row,
    create: async (doc) => (row = doc),
  };
};
const report = (positionSec, durationSec = 1000) => ({ user: "u", profile: "p", contentType: "movie", contentId: "c", positionSec, durationSec });
const opts = (calls) => ({ now: new Date("2026-11-01T00:00:00Z"), completePercent: 95, minSaveSec: 10, onSignalChanged: () => calls.push(1) });

test("first row created -> signal; heartbeat -> NO signal", async () => {
  const store = makeStore();
  const calls = [];
  await saveProgress(store, report(50), opts(calls));
  assert.equal(calls.length, 1);
  for (const pos of [60, 75, 90, 120]) await saveProgress(store, report(pos), opts(calls));
  assert.equal(calls.length, 1, "heartbeats must not invalidate");
});

test("status flips in_progress -> completed -> in_progress: signal each time", async () => {
  const store = makeStore();
  const calls = [];
  await saveProgress(store, report(50), opts(calls)); // created (1)
  await saveProgress(store, report(990), opts(calls)); // completed (2)
  await saveProgress(store, report(995), opts(calls)); // still completed: no signal
  assert.equal(calls.length, 2);
  await saveProgress(store, report(100), opts(calls)); // back to in progress (3)
  assert.equal(calls.length, 3);
});

test("a too-short first click creates nothing and signals nothing; no callback = old behaviour", async () => {
  const store = makeStore();
  const calls = [];
  const out = await saveProgress(store, report(3), opts(calls));
  assert.equal(out.saved, false);
  assert.equal(calls.length, 0);
  const plain = await saveProgress(makeStore(), report(50), { now: new Date(), completePercent: 95, minSaveSec: 10 });
  assert.equal(plain.saved, true);
});
