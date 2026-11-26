import test from "node:test";
import assert from "node:assert/strict";
import { setFeedback, clearFeedback, listFeedback } from "../services/feedbackService.js";

// In-memory stand-in for the Feedback collection (same interface as mongoFeedbackStore).
const fakeStore = ({ duplicateOnFirstUpsert = false } = {}) => {
  const rows = new Map();
  const keyOf = (k) => `${k.profile}|${k.contentType}|${k.contentId}`;
  let injected = false;
  let upserts = 0;
  return {
    rows,
    get upserts() {
      return upserts;
    },
    find: async (key) => rows.get(keyOf(key)) ?? null,
    upsert: async (key, fields, { user }) => {
      if (duplicateOnFirstUpsert && !injected) {
        injected = true;
        const error = new Error("E11000 duplicate key");
        error.code = 11000;
        throw error;
      }
      upserts++;
      const row = { ...(rows.get(keyOf(key)) ?? { ...key, user }), ...fields };
      rows.set(keyOf(key), row);
      return row;
    },
    delete: async (key) => {
      rows.delete(keyOf(key));
    },
    list: async ({ profile, contentType, limit }) =>
      [...rows.values()].filter((r) => r.profile === profile && r.contentType === contentType).slice(0, limit),
  };
};

const base = { user: "u1", profile: "p1", contentType: "movie", contentId: "m1" };
const T0 = new Date("2026-11-01T00:00:00Z");
const T1 = new Date("2026-11-02T00:00:00Z");

test("not_interested sets the sentiment", async () => {
  const store = fakeStore();
  const state = await setFeedback(store, { ...base, type: "not_interested" }, { now: T0 });
  assert.deepEqual(state, { contentId: "m1", sentiment: "not_interested", watched: false });
});

test("not_interested and more_like_this replace each other (never both)", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "more_like_this" }, { now: T0 });
  let state = await setFeedback(store, { ...base, type: "not_interested" }, { now: T1 });
  assert.equal(state.sentiment, "not_interested");
  state = await setFeedback(store, { ...base, type: "more_like_this" }, { now: T1 });
  assert.equal(state.sentiment, "more_like_this");
  assert.equal(store.rows.size, 1);
});

test("already_watched is independent of the sentiment", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "more_like_this" }, { now: T0 });
  const state = await setFeedback(store, { ...base, type: "already_watched" }, { now: T1 });
  assert.deepEqual(state, { contentId: "m1", sentiment: "more_like_this", watched: true });
});

test("same call repeated: same result, no write, timestamp not bumped", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "not_interested" }, { now: T0 });
  const writes = store.upserts;
  const state = await setFeedback(store, { ...base, type: "not_interested" }, { now: T1 });
  assert.equal(state.sentiment, "not_interested");
  assert.equal(store.upserts, writes);
  assert.deepEqual([...store.rows.values()][0].sentimentAt, T0);

  await setFeedback(store, { ...base, type: "already_watched" }, { now: T0 });
  const writes2 = store.upserts;
  await setFeedback(store, { ...base, type: "already_watched" }, { now: T1 });
  assert.equal(store.upserts, writes2);
});

test("clear with a sentiment type only clears when it matches", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "more_like_this" }, { now: T0 });
  let state = await clearFeedback(store, { ...base, type: "not_interested" });
  assert.equal(state.sentiment, "more_like_this"); // different sentiment stored: no-op
  state = await clearFeedback(store, { ...base, type: "more_like_this" });
  assert.deepEqual(state, { contentId: "m1", sentiment: null, watched: false });
});

test("empty rows are deleted, never kept", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "not_interested" }, { now: T0 });
  await setFeedback(store, { ...base, type: "already_watched" }, { now: T0 });
  await clearFeedback(store, { ...base, type: "sentiment" });
  assert.equal(store.rows.size, 1); // still watched
  const state = await clearFeedback(store, { ...base, type: "already_watched" });
  assert.deepEqual(state, { contentId: "m1", sentiment: null, watched: false });
  assert.equal(store.rows.size, 0);
});

test("clear with no type clears everything; clearing a missing row is a harmless no-op", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "more_like_this" }, { now: T0 });
  await setFeedback(store, { ...base, type: "already_watched" }, { now: T0 });
  const state = await clearFeedback(store, { ...base });
  assert.deepEqual(state, { contentId: "m1", sentiment: null, watched: false });
  assert.equal(store.rows.size, 0);
  assert.deepEqual(await clearFeedback(store, { ...base }), { contentId: "m1", sentiment: null, watched: false });
});

test("duplicate-key race (two taps at once): retried once, ends with ONE row", async () => {
  const store = fakeStore({ duplicateOnFirstUpsert: true });
  const state = await setFeedback(store, { ...base, type: "not_interested" }, { now: T0 });
  assert.equal(state.sentiment, "not_interested");
  assert.equal(store.rows.size, 1);
});

test("another error from the store is not swallowed", async () => {
  const store = fakeStore();
  store.upsert = async () => {
    throw new Error("db down");
  };
  await assert.rejects(setFeedback(store, { ...base, type: "not_interested" }), /db down/);
});

test("unknown type -> 400 VALIDATION_ERROR", async () => {
  const store = fakeStore();
  await assert.rejects(setFeedback(store, { ...base, type: "love_it" }), (e) => e.status === 400 && e.code === "VALIDATION_ERROR");
  await assert.rejects(clearFeedback(store, { ...base, type: "love_it" }), (e) => e.status === 400);
});

test("feedback is per profile", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "not_interested" }, { now: T0 });
  const other = await setFeedback(store, { ...base, profile: "p2", type: "more_like_this" }, { now: T0 });
  assert.equal(other.sentiment, "more_like_this");
  assert.equal(store.rows.size, 2);
});

test("listFeedback returns plain rows for one profile", async () => {
  const store = fakeStore();
  await setFeedback(store, { ...base, type: "not_interested" }, { now: T0 });
  await setFeedback(store, { ...base, contentId: "m2", type: "already_watched" }, { now: T0 });
  await setFeedback(store, { ...base, profile: "p2", contentId: "m3", type: "already_watched" }, { now: T0 });
  const list = await listFeedback(store, { profile: "p1" });
  assert.deepEqual(list.map((r) => r.contentId).sort(), ["m1", "m2"]);
  assert.equal(list.find((r) => r.contentId === "m2").watched, true);
});
