import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { createFeedbackController } = await import("../controllers/feedback.controller.js");

const ID = (n) => String(n).padStart(24, "0");
const kids = { _id: "p-kids", isKids: true, maturityLevel: "7+" };
const adult = { _id: "p-adult", isKids: false, maturityLevel: "All" };

const movies = {
  kid: { _id: ID(1), isPublished: true, maturityRating: "All" },
  adult: { _id: ID(2), isPublished: true, maturityRating: "18+" },
  hidden: { _id: ID(3), isPublished: false, maturityRating: "All" },
};
const MovieModel = {
  findById: (id) => ({
    select: () => ({ lean: async () => Object.values(movies).find((m) => m._id === id) ?? null }),
  }),
};

const makeStore = () => {
  const rows = new Map();
  const k = (key) => `${key.profile}|${key.contentId}`;
  return {
    rows,
    find: async (key) => rows.get(k(key)) ?? null,
    upsert: async (key, fields, { user }) => {
      const row = { ...(rows.get(k(key)) ?? { ...key, user }), ...fields };
      rows.set(k(key), row);
      return row;
    },
    delete: async (key) => rows.delete(k(key)),
    list: async ({ profile }) => [...rows.values()].filter((r) => r.profile === profile),
  };
};

const setup = () => {
  const store = makeStore();
  const calls = [];
  const invalidation = { onFeedbackChanged: (id) => calls.push(id) };
  const c = createFeedbackController({ MovieModel, store, invalidation });
  return { store, calls, ...c };
};

const run = async (handler, req) => {
  let body;
  await handler({ user: { _id: "u1" }, ...req }, { json: (b) => (body = b) });
  return body;
};
const post = (profile, contentId, action, contentType = "movie") => ({
  profile,
  validated: { body: { contentId, contentType, action } },
});

test("behavior table: set, replace, repeat, watched, clears", async () => {
  const { setFeedback, calls } = setup();
  const id = movies.kid._id;
  const call = (action) => run(setFeedback, post(adult, id, action));

  assert.equal((await call("not_interested")).sentiment, "not_interested");
  assert.equal((await call("more_like_this")).sentiment, "more_like_this"); // replaces
  assert.equal((await call("not_interested")).sentiment, "not_interested"); // replaces back
  const repeat = await call("not_interested");
  assert.deepEqual(repeat, { contentId: id, contentType: "movie", sentiment: "not_interested", watched: false });
  const watched = await call("already_watched");
  assert.deepEqual([watched.sentiment, watched.watched], ["not_interested", true]); // sentiment unchanged
  assert.equal((await call("clear_watched")).watched, false);
  const cleared = await call("clear_sentiment");
  assert.deepEqual([cleared.sentiment, cleared.watched], [null, false]);
  assert.equal(calls.length, 7); // once per successful write
});

test("missing or unpublished title -> 404 NOT_FOUND, no invalidation", async () => {
  const { setFeedback, calls } = setup();
  for (const id of [ID(99), movies.hidden._id]) {
    await assert.rejects(run(setFeedback, post(adult, id, "not_interested")), (e) => e.status === 404 && e.code === "NOT_FOUND");
  }
  assert.equal(calls.length, 0);
});

test("Kids profile + adult title -> 403 CONTENT_RESTRICTED, nothing stored, no invalidation", async () => {
  const { setFeedback, store, calls } = setup();
  for (const action of ["not_interested", "more_like_this", "already_watched"]) {
    await assert.rejects(
      run(setFeedback, post(kids, movies.adult._id, action)),
      (e) => e.status === 403 && e.code === "CONTENT_RESTRICTED",
    );
  }
  assert.equal(store.rows.size, 0);
  assert.equal(calls.length, 0);
  // the same Kids profile CAN give feedback on a kids title, and an adult profile on the adult one
  assert.equal((await run(setFeedback, post(kids, movies.kid._id, "more_like_this"))).sentiment, "more_like_this");
  assert.equal((await run(setFeedback, post(adult, movies.adult._id, "not_interested"))).sentiment, "not_interested");
});

test("clear works for a deleted or restricted title (no movie lookup)", async () => {
  const { setFeedback, clearFeedback, store } = setup();
  await run(setFeedback, post(adult, movies.adult._id, "not_interested"));
  // the same title is now restricted for this profile (e.g. switched to Kids): clear must still work
  const res = await run(clearFeedback, {
    profile: { ...adult, isKids: true },
    validated: { params: { contentId: movies.adult._id }, query: { profileId: adult._id } },
  });
  assert.deepEqual([res.sentiment, res.watched], [null, false]);
  assert.equal(store.rows.size, 0);
  // clear_sentiment through POST works for an id that does not exist at all
  const res2 = await run(setFeedback, post(adult, ID(99), "clear_sentiment"));
  assert.deepEqual([res2.sentiment, res2.watched], [null, false]);
});

test("DELETE is idempotent, honours ?clear=, and invalidates once per call", async () => {
  const { setFeedback, clearFeedback, calls } = setup();
  const id = movies.kid._id;
  await run(setFeedback, post(adult, id, "more_like_this"));
  await run(setFeedback, post(adult, id, "already_watched"));
  const del = (clear) =>
    run(clearFeedback, { profile: adult, validated: { params: { contentId: id }, query: { profileId: adult._id, clear } } });
  assert.deepEqual((await del("sentiment")).watched, true);
  assert.deepEqual(await del(undefined), { contentId: id, contentType: "movie", sentiment: null, watched: false });
  assert.deepEqual(await del(undefined), { contentId: id, contentType: "movie", sentiment: null, watched: false });
  assert.equal(calls.length, 2 + 3);
});

test("non-movie content type -> 400 UNSUPPORTED_CONTENT_TYPE", async () => {
  const { setFeedback, clearFeedback } = setup();
  await assert.rejects(
    run(setFeedback, post(adult, movies.kid._id, "not_interested", "episode")),
    (e) => e.status === 400 && e.code === "UNSUPPORTED_CONTENT_TYPE",
  );
  await assert.rejects(
    run(clearFeedback, { profile: adult, validated: { params: { contentId: ID(1) }, query: { contentType: "episode" } } }),
    (e) => e.code === "UNSUPPORTED_CONTENT_TYPE",
  );
});

test("a store failure is not swallowed and does not invalidate", async () => {
  const { setFeedback, store, calls } = setup();
  store.upsert = async () => {
    throw new Error("db down");
  };
  await assert.rejects(run(setFeedback, post(adult, movies.kid._id, "not_interested")), /db down/);
  assert.equal(calls.length, 0);
});

test("feedback on profile A never shows up for profile B; list has no internals", async () => {
  const { setFeedback, listFeedback } = setup();
  await run(setFeedback, post(adult, movies.kid._id, "not_interested"));
  const a = await run(listFeedback, { profile: adult });
  const b = await run(listFeedback, { profile: kids });
  assert.deepEqual(a.items, [{ contentId: movies.kid._id, contentType: "movie", sentiment: "not_interested", watched: false }]);
  assert.deepEqual(b.items, []);
});
