import test from "node:test";
import assert from "node:assert/strict";

process.env.JWT_SECRET = "j".repeat(40);
const { saveProgress } = await import("../services/progressService.js");

// In-memory stand-in for the PlaybackProgress collection with the same semantics:
// updateIfNotNewer only touches an existing row whose clientUpdatedAt is null or <= the new timestamp.
const fakeStore = ({ failFirstCreateWithDuplicate = false } = {}) => {
  const rows = new Map();
  const keyOf = (k) => `${k.profile}|${k.contentType}|${k.contentId}`;
  let injected = false;
  return {
    rows,
    updateIfNotNewer: async (key, fields, ts) => {
      const row = rows.get(keyOf(key));
      if (!row) return null;
      if (row.clientUpdatedAt !== null && row.clientUpdatedAt > ts) return null;
      Object.assign(row, fields);
      return row;
    },
    find: async (key) => rows.get(keyOf(key)) ?? null,
    create: async (doc) => {
      if (failFirstCreateWithDuplicate && !injected) {
        injected = true;
        // Another device inserted at the same instant.
        rows.set(keyOf(doc), { ...doc, positionSec: 50, clientUpdatedAt: new Date(doc.clientUpdatedAt.getTime() - 1) });
        const error = new Error("E11000 duplicate key");
        error.code = 11000;
        throw error;
      }
      const row = { ...doc };
      rows.set(keyOf(doc), row);
      return row;
    },
  };
};

const base = { user: "u1", profile: "p1", contentType: "movie", contentId: "m1", durationSec: 600 };
const T0 = new Date("2026-11-22T10:00:00Z");
const at = (sec) => T0.getTime() + sec * 1000;
const save = (store, extra, opts = {}) =>
  saveProgress(store, { ...base, ...extra }, { now: new Date(at(extra.nowSec ?? 0)), completePercent: 90, minSaveSec: 10, ...opts });

test("first save creates the row with computed percent", async () => {
  const store = fakeStore();
  const r = await save(store, { positionSec: 120, clientTs: at(0) });
  assert.equal(r.saved, true);
  assert.equal(r.stale, false);
  assert.equal(r.progress.percent, 20);
  assert.equal(r.progress.completed, false);
  assert.equal(store.rows.size, 1);
});

test("under the minimum position no row is created", async () => {
  const store = fakeStore();
  const r = await save(store, { positionSec: 4, clientTs: at(0) });
  assert.deepEqual({ saved: r.saved, stale: r.stale, progress: r.progress }, { saved: false, stale: false, progress: null });
  assert.equal(store.rows.size, 0);
});

test("but an EXISTING row is updated even below the minimum (user restarted the movie)", async () => {
  const store = fakeStore();
  await save(store, { positionSec: 300, clientTs: at(0) });
  const r = await save(store, { positionSec: 2, clientTs: at(10), nowSec: 10 });
  assert.equal(r.saved, true);
  assert.equal(r.progress.positionSec, 2);
});

test("a newer save replaces an older one", async () => {
  const store = fakeStore();
  await save(store, { positionSec: 120, clientTs: at(0) });
  const r = await save(store, { positionSec: 200, clientTs: at(30), nowSec: 30 });
  assert.equal(r.saved, true);
  assert.equal(r.progress.positionSec, 200);
});

test("an OLDER save (delayed offline retry) is ignored and the stored value is returned", async () => {
  const store = fakeStore();
  await save(store, { positionSec: 300, clientTs: at(60), nowSec: 60 });
  const r = await save(store, { positionSec: 100, clientTs: at(10), nowSec: 70 });
  assert.equal(r.saved, false);
  assert.equal(r.stale, true);
  assert.equal(r.progress.positionSec, 300);
  assert.equal([...store.rows.values()][0].positionSec, 300);
});

test("completion flips on at the threshold and back off when the movie is rewatched", async () => {
  const store = fakeStore();
  const done = await save(store, { positionSec: 560, clientTs: at(0) });
  assert.equal(done.progress.completed, true);
  assert.ok(done.progress.completedAt instanceof Date);

  const again = await save(store, { positionSec: 30, clientTs: at(100), nowSec: 100 });
  assert.equal(again.progress.completed, false);
  assert.equal(again.progress.completedAt, null);
});

test("a save always un-hides the row", async () => {
  const store = fakeStore();
  await save(store, { positionSec: 120, clientTs: at(0) });
  [...store.rows.values()][0].hidden = true;
  const r = await save(store, { positionSec: 130, clientTs: at(15), nowSec: 15 });
  assert.equal(r.progress.hidden, false);
});

test("two devices inserting at the same moment: the duplicate-key race is resolved, no crash", async () => {
  const store = fakeStore({ failFirstCreateWithDuplicate: true });
  const r = await save(store, { positionSec: 120, clientTs: at(5), nowSec: 5 });
  // The rival row is 1 ms older than ours, so ours wins the retry.
  assert.equal(r.saved, true);
  assert.equal(r.progress.positionSec, 120);
});

test("invalid numbers are rejected before touching the store", async () => {
  const store = fakeStore();
  await assert.rejects(save(store, { positionSec: -5, clientTs: at(0) }), { code: "VALIDATION_ERROR" });
  await assert.rejects(save(store, { positionSec: 10, durationSec: 0, clientTs: at(0) }), { code: "VALIDATION_ERROR" });
  assert.equal(store.rows.size, 0);
});

test("a client clock far in the future cannot lock out later saves", async () => {
  const store = fakeStore();
  // Device with a clock a year ahead: its timestamp is clamped to server time.
  await save(store, { positionSec: 120, clientTs: at(365 * 24 * 3600) });
  const r = await save(store, { positionSec: 200, clientTs: at(30), nowSec: 30 });
  assert.equal(r.saved, true);
});
