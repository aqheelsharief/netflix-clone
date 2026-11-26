import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { createRecommendationController } = await import("../controllers/recommendation.controller.js");
const { createFeedbackController } = await import("../controllers/feedback.controller.js");
const { createRecommendationService } = await import("../services/recommendation/recommendationService.js");
const { createSnapshotCache } = await import("../services/recommendation/snapshotCache.js");
import { hex, makeCatalog, makeRepos, fakeRanker, testConfig, silentLogger, warmProgress, ADULT } from "./recFixtures.js";

// Every body has EXACTLY the fields of doc 4 section 1: no score parts, no _id, no videoUrl, no extra ids.
const T0 = Date.parse("2026-11-01T00:00:00Z");
const catalog = makeCatalog();
for (let n = 40; n < 80; n++) catalog.push({ ...catalog[n % 30], _id: hex(n), title: `Extra ${n}`, views: 400 - n });
const repos = makeRepos({
  catalog,
  progress: warmProgress(new Date(T0)),
  feedback: [{ contentId: hex(9), sentiment: "more_like_this", sentimentAt: new Date(T0), watched: true, watchedAt: new Date(T0) }],
});
const config = testConfig();
const cache = createSnapshotCache({ ttlMs: config.cacheTtlMs, clock: () => T0 });
const ranker = fakeRanker({
  home: ({ shortlist }) => ({ scores: new Map(shortlist.map((m) => [String(m._id), { score: 80, reason: "r".repeat(60) }])), source: "groq" }),
  search: () => null,
});
const service = createRecommendationService({ repos, aiRanker: ranker, cache, config, clock: () => T0, logger: silentLogger });
const c = createRecommendationController({ service, logger: silentLogger });
const call = async (handler, req) => {
  let body;
  await handler({ profile: ADULT, ...req }, { json: (b) => (body = b) });
  return body;
};
const keys = (o) => Object.keys(o).sort();

const ITEM_REQUIRED = ["backdrop", "cast", "contentType", "description", "duration", "feedback", "genres", "id", "isNew", "isTop10", "language", "maturityRating", "poster", "rating", "title", "year"];
const ITEM_OPTIONAL = ["matchPct", "reason"];
const checkItem = (item, { matchPct }) => {
  const k = keys(item);
  for (const field of ITEM_REQUIRED) assert.ok(k.includes(field), `missing ${field}`);
  for (const field of k) assert.ok([...ITEM_REQUIRED, ...ITEM_OPTIONAL].includes(field), `unexpected field ${field}`);
  assert.equal(item.contentType, "movie");
  assert.deepEqual(keys(item.feedback), ["sentiment", "watched"]);
  assert.ok(item.cast.length <= 5);
  assert.ok(item.reason === undefined || item.reason.length <= 80);
  assert.equal(matchPct, item.matchPct !== undefined);
  if (item.matchPct !== undefined) assert.ok(item.matchPct >= 1 && item.matchPct <= 99);
  assert.match(item.id, /^[0-9a-f]{24}$/);
};

test("home", async () => {
  const home = await call(c.getHome, { validated: { query: {} } });
  assert.deepEqual(keys(home), ["generatedAt", "nextPage", "rows", "snapshotId", "source"]);
  assert.ok(["ai", "heuristic", "cold_start"].includes(home.source));
  assert.equal(home.rows[0].key, "top_picks");
  for (const row of home.rows) {
    assert.deepEqual(keys(row), ["items", "key", "title"]);
    for (const item of row.items) checkItem(item, { matchPct: true });
  }
  assert.equal(home.rows[0].items[0].reason?.length, 60);
});

test("feedback state shows on cards (More Like This + watched)", async () => {
  const sim = await call(c.getSimilar, { validated: { params: { id: hex(3) }, query: { limit: 24 } } });
  const found = [...sim.items].find((i) => i.id === hex(9));
  if (found) assert.deepEqual(found.feedback, { sentiment: "more_like_this", watched: true });
});

test("page and reset", async () => {
  const home = await call(c.getHome, { validated: { query: {} } });
  const page = await call(c.getPage, { validated: { query: { snapshotId: home.snapshotId, page: 1, limit: 5 } } });
  assert.deepEqual(keys(page), ["hasMore", "items", "page", "snapshotId"]);
  for (const item of page.items) checkItem(item, { matchPct: true });

  const reset = await call(c.getPage, { validated: { query: { snapshotId: "stale-stale", page: 1, limit: 5 } } });
  assert.deepEqual(keys(reset), ["generatedAt", "nextPage", "reset", "rows", "snapshotId", "source"]);
  assert.equal(reset.reset, true);
});

test("page without snapshotId: page shape, nothing else", async () => {
  const page = await call(c.getPage, { validated: { query: { page: 1, limit: 5 } } });
  assert.deepEqual(keys(page), ["hasMore", "items", "page", "snapshotId"]);
});

test("similar", async () => {
  const body = await call(c.getSimilar, { validated: { params: { id: hex(3) }, query: { limit: 6 } } });
  assert.deepEqual(keys(body), ["items", "seedId"]);
  for (const item of body.items) checkItem(item, { matchPct: false });
});

test("search response shape", async () => {
  const body = await call(c.search, { validated: { query: { q: "movie", limit: 5 } } });
  assert.deepEqual(keys(body), ["items", "query", "source"]);
  assert.ok(["ai", "text"].includes(body.source));
  for (const item of body.items) checkItem(item, { matchPct: false });
});

test("no response ever contains videoUrl, _id, views, score parts or a Mongo version key", async () => {
  const bodies = [
    await call(c.getHome, { validated: { query: {} } }),
    await call(c.getSimilar, { validated: { params: { id: hex(3) }, query: { limit: 24 } } }),
    await call(c.search, { validated: { query: { q: "movie", limit: 50 } } }),
  ];
  const text = JSON.stringify(bodies);
  for (const forbidden of ["videoUrl", "secret-", '"_id"', '"views"', '"score"', '"parts"', "__v"]) assert.equal(text.includes(forbidden), false, forbidden);
});

test("feedback set / clear / list bodies", async () => {
  const rows = new Map();
  const store = {
    find: async (k) => rows.get(`${k.contentId}`) ?? null,
    upsert: async (k, f, { user }) => (rows.set(`${k.contentId}`, { ...k, user, ...f }), rows.get(`${k.contentId}`)),
    delete: async (k) => rows.delete(`${k.contentId}`),
    list: async () => [...rows.values()],
  };
  const MovieModel = { findById: (id) => ({ select: () => ({ lean: async () => catalog.find((m) => String(m._id) === String(id)) }) }) };
  const f = createFeedbackController({ MovieModel, store, invalidation: { onFeedbackChanged() {} } });
  const set = await call(f.setFeedback, { user: { _id: "u" }, validated: { body: { contentId: hex(3), contentType: "movie", action: "more_like_this" } } });
  assert.deepEqual(keys(set), ["contentId", "contentType", "sentiment", "watched"]);
  const list = await call(f.listFeedback, { user: { _id: "u" } });
  assert.deepEqual(keys(list), ["items"]);
  assert.deepEqual(keys(list.items[0]), ["contentId", "contentType", "sentiment", "watched"]);
  const cleared = await call(f.clearFeedback, { user: { _id: "u" }, validated: { params: { contentId: hex(3) }, query: {} } });
  assert.deepEqual(cleared, { contentId: hex(3), contentType: "movie", sentiment: null, watched: false });
});
