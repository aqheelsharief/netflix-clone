import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);

const { default: validate } = await import("../middleware/validate.js");
const { default: noStore } = await import("../middleware/noStore.js");
const { withOwnedProfile } = await import("../middleware/ownedProfile.middleware.js");
const { feedbackLimiter } = await import("../middleware/rateLimit.middleware.js");
const { feedbackBody, feedbackParams, feedbackQuery } = await import("../validators/recommendation.schema.js");
const { createInvalidation } = await import("../services/recommendation/invalidation.js");
const { errorHandler } = await import("../middleware/error.middleware.js");

const ID = "a".repeat(24);

// ---- schemas ----
test("feedbackBody: valid, default contentType, strict, enums", () => {
  const ok = feedbackBody.safeParse({ contentId: ID, action: "not_interested" });
  assert.equal(ok.success, true);
  assert.equal(ok.data.contentType, "movie");
  for (const bad of [
    { contentId: ID, action: "love_it" },
    { contentId: "123", action: "not_interested" },
    { contentId: ID, action: "not_interested", profile: "x" }, // unknown field
    { contentId: ID },
  ]) {
    assert.equal(feedbackBody.safeParse(bad).success, false);
  }
  for (const action of ["more_like_this", "already_watched", "clear_sentiment", "clear_watched"]) {
    assert.equal(feedbackBody.safeParse({ contentId: ID, action }).success, true);
  }
});

test("feedbackParams / feedbackQuery", () => {
  assert.equal(feedbackParams.safeParse({ contentId: ID }).success, true);
  assert.equal(feedbackParams.safeParse({ contentId: "x".repeat(24) }).success, false);
  assert.equal(feedbackQuery.safeParse({ profileId: ID, clear: "sentiment" }).success, true);
  assert.equal(feedbackQuery.safeParse({ profileId: ID, clear: "everything" }).success, false);
  assert.equal(feedbackQuery.safeParse({ profileId: ID, extra: 1 }).success, false);
});

// ---- validate(schema, source) ----
const runMw = async (mw, req) => {
  let nextCalled = false;
  let error = null;
  try {
    await mw(req, {}, () => (nextCalled = true));
  } catch (e) {
    error = e;
  }
  return { nextCalled, error };
};

test("validate: body keeps old behavior; query/params fill req.validated and never touch req.query", async () => {
  const req = { body: { contentId: ID, action: "more_like_this" }, query: { profileId: ID, clear: "watched" }, params: { contentId: ID } };
  assert.equal((await runMw(validate(feedbackBody), req)).nextCalled, true);
  assert.equal((await runMw(validate(feedbackQuery, "query"), req)).nextCalled, true);
  assert.equal((await runMw(validate(feedbackParams, "params"), req)).nextCalled, true);
  assert.equal(req.validated.body.contentType, "movie");
  assert.equal(req.validated.query.clear, "watched");
  assert.equal(req.validated.params.contentId, ID);
  assert.equal(req.body.contentType, "movie"); // legacy: body replaced by parsed data
  assert.deepEqual(req.query, { profileId: ID, clear: "watched" }); // untouched
});

test("validate: failure -> 400 VALIDATION_ERROR", async () => {
  const { error } = await runMw(validate(feedbackQuery, "query"), { query: { profileId: "nope" } });
  assert.equal(error.status, 400);
  assert.equal(error.code, "VALIDATION_ERROR");
});

// ---- withOwnedProfile: depends on Profile model; stub via a fake through the real service's contract ----
test("withOwnedProfile: missing / repeated profileId -> 400", async () => {
  for (const profileId of [undefined, "", ["a", "b"], { $ne: 1 }]) {
    const { error } = await runMw(withOwnedProfile, { query: { profileId }, user: { _id: "u1" } });
    assert.equal(error?.status, 400);
    assert.equal(error?.code, "VALIDATION_ERROR");
  }
});

test("withOwnedProfile: malformed id -> 404 NOT_FOUND (no DB call needed)", async () => {
  const { error } = await runMw(withOwnedProfile, { query: { profileId: "not-an-id" }, user: { _id: "u1" } });
  assert.equal(error?.status, 404);
  assert.equal(error?.code, "NOT_FOUND");
});

// ---- noStore + limiter on a real server ----
const listen = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });

test("noStore: headers set, no ETag, a matching If-None-Match never gives 304", async () => {
  const app = express();
  let n = 0;
  app.get("/x", noStore, (req, res) => res.json({ n: ++n })); // different body each time
  app.get("/same", noStore, (req, res) => res.json({ same: true })); // identical body each time
  const { server, base } = await listen(app);
  try {
    const first = await fetch(`${base}/same`);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("cache-control"), "private, no-store");
    assert.equal(first.headers.get("vary"), "Authorization");
    assert.equal(first.headers.get("etag"), null);
    // even if a client sends a validator for an identical body, it must get a full 200
    const second = await fetch(`${base}/same`, { headers: { "If-None-Match": 'W/"d-anything"' } });
    assert.equal(second.status, 200);
    const third = await fetch(`${base}/x`);
    assert.equal(third.headers.get("etag"), null);
  } finally {
    server.close();
  }
});

test("feedbackLimiter: 61st call in a minute -> 429 RATE_LIMITED; two users have separate buckets", async () => {
  process.env.FEEDBACK_RATE_PER_MIN = "3";
  const app = express();
  app.use((req, res, next) => {
    req.user = { _id: req.headers["x-user"] };
    next();
  });
  app.use(feedbackLimiter);
  app.get("/f", (req, res) => res.json({ ok: true }));
  const { server, base } = await listen(app);
  try {
    const hit = (user) => fetch(`${base}/f`, { headers: { "x-user": user } });
    for (let i = 0; i < 3; i++) assert.equal((await hit("A")).status, 200);
    const blocked = await hit("A");
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.code, "RATE_LIMITED");
    assert.ok(body.message.length > 0);
    assert.equal((await hit("B")).status, 200);
  } finally {
    server.close();
    delete process.env.FEEDBACK_RATE_PER_MIN;
  }
});

// ---- invalidation stub ----
test("invalidation: calls the right cache methods, swallows errors, is a no-op without a cache", () => {
  const calls = [];
  const cache = { invalidate: (id) => calls.push(["one", id]), invalidateAll: () => calls.push(["all"]) };
  const ranker = { forget: (id) => calls.push(["forget", id]) };
  const inv = createInvalidation({ cache, aiRanker: ranker, logger: { error() {} } });
  inv.onFeedbackChanged("p1");
  inv.onWatchlistChanged("p1");
  inv.onProgressSignalChanged("p1");
  inv.onProfileChanged("p1");
  inv.onCatalogChanged();
  assert.deepEqual(calls, [["one", "p1"], ["one", "p1"], ["one", "p1"], ["one", "p1"], ["forget", "p1"], ["all"]]);

  const logged = [];
  const broken = createInvalidation({
    cache: { invalidate: () => { throw new Error("boom"); } },
    logger: { error: (m) => logged.push(m) },
  });
  assert.doesNotThrow(() => broken.onFeedbackChanged("p1"));
  assert.equal(logged.length, 1);
  assert.doesNotThrow(() => createInvalidation().onFeedbackChanged("p1"));
});

// ---- stage C: the rest of the invalidation map ----
test("invalidation: every event calls the right cache / ranker method", async () => {
  const calls = [];
  const cache = { invalidate: (id) => calls.push(["invalidate", id]), invalidateAll: () => calls.push(["invalidateAll"]) };
  const aiRanker = { forget: (id) => calls.push(["forget", id]) };
  const feedbackCleanup = { deleteForProfile: async (id) => calls.push(["delProfile", id]), deleteForMovie: async (id) => calls.push(["delMovie", id]) };
  const inv = createInvalidation({ cache, aiRanker, feedbackCleanup, logger: { error() {} } });
  inv.onFeedbackChanged("p1");
  inv.onWatchlistChanged("p2");
  inv.onProgressSignalChanged("p3");
  inv.onProfileChanged("p4");
  inv.onProfileDeleted("p5");
  inv.onCatalogChanged();
  inv.onMovieDeleted("m1");
  assert.deepEqual(calls, [
    ["invalidate", "p1"], ["invalidate", "p2"], ["invalidate", "p3"],
    ["invalidate", "p4"], ["forget", "p4"],
    ["invalidate", "p5"], ["forget", "p5"], ["delProfile", "p5"],
    ["invalidateAll"],
    ["invalidateAll"], ["delMovie", "m1"],
  ]);
});

test("invalidation: feedback does NOT clear the AI memo", () => {
  const forgot = [];
  const inv = createInvalidation({ cache: { invalidate() {} }, aiRanker: { forget: (id) => forgot.push(id) } });
  inv.onFeedbackChanged("p1");
  assert.deepEqual(forgot, []);
});

test("invalidation: sync and async cleanup errors are logged and swallowed (never a 500)", async () => {
  const errors = [];
  const inv = createInvalidation({
    cache: { invalidate() { throw new Error("boom"); }, invalidateAll() { throw new Error("boom2"); } },
    feedbackCleanup: { deleteForProfile: () => Promise.reject(new Error("db")), deleteForMovie: () => Promise.reject(new Error("db2")) },
    logger: { error: (m) => errors.push(m) },
  });
  assert.doesNotThrow(() => { inv.onFeedbackChanged("p"); inv.onCatalogChanged(); inv.onProfileDeleted("p"); inv.onMovieDeleted("m"); });
  await new Promise((r) => setImmediate(r));
  assert.ok(errors.length >= 4);
});

test("invalidation: no cache and no cleanup wired is a harmless no-op", () => {
  const inv = createInvalidation();
  assert.doesNotThrow(() => { inv.onProfileDeleted("p"); inv.onMovieDeleted("m"); inv.onCatalogChanged(); });
});
