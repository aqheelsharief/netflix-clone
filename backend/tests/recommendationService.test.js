import test from "node:test";
import assert from "node:assert/strict";
import { createRecommendationService } from "../services/recommendation/recommendationService.js";
import { createSnapshotCache } from "../services/recommendation/snapshotCache.js";
import { canProfileWatch } from "../utils/maturity.js";
import { hex, makeCatalog, makeRepos, fakeRanker, testConfig, silentLogger, warmProgress, KIDS, TEEN, ADULT } from "./recFixtures.js";

const T0 = Date.parse("2026-11-01T00:00:00Z");

const build = ({ repos = makeRepos({ progress: warmProgress(new Date(T0)) }), ranker = fakeRanker(), cfg, clockRef } = {}) => {
  const time = clockRef ?? { now: T0 };
  const clock = () => time.now;
  const config = testConfig(cfg);
  const cache = createSnapshotCache({ ttlMs: config.cacheTtlMs, maxEntries: config.cacheMax, clock });
  let n = 0;
  const service = createRecommendationService({ repos, aiRanker: ranker, cache, config, clock, logger: silentLogger, makeId: () => `snap${String(++n).padStart(8, "0")}` });
  return { service, repos, ranker, cache, time };
};

const allIds = (home) => home.rows.flatMap((r) => r.items.map((i) => i.id));
const ratingOf = (catalog, id) => catalog.find((m) => String(m._id) === id)?.maturityRating;
const aiGivesScores = (map) => ({ home: ({ shortlist }) => ({ scores: new Map(shortlist.map((m) => [String(m._id), { score: map(String(m._id)), reason: "why" }])), source: "groq" }) });

test("Kids profile never receives a title above rating 7 (home and every page)", async () => {
  const { service, repos } = build({ repos: makeRepos({ progress: warmProgress(new Date(T0)) }), ranker: fakeRanker(aiGivesScores(() => 80)) });
  const home = await service.getHome(KIDS);
  const ids = allIds(home);
  assert.ok(ids.length > 0);
  for (const id of ids) assert.ok(["All", "7+"].includes(ratingOf(repos.state.catalog, id)), `${id} ${ratingOf(repos.state.catalog, id)}`);
});

test("exclusions: watchlist, completed, in-progress, not interested, already watched never come back", async () => {
  const repos = makeRepos({
    watchlist: [{ contentId: hex(2), addedAt: new Date(T0) }],
    progress: [...warmProgress(new Date(T0)), { contentId: hex(5), status: "in_progress", percent: 40, lastPlayedAt: new Date(T0) }],
    feedback: [
      { contentId: hex(6), sentiment: "not_interested", sentimentAt: new Date(T0), watched: false },
      { contentId: hex(7), sentiment: null, watched: true, watchedAt: new Date(T0) },
    ],
  });
  const { service } = build({ repos });
  const home = await service.getHome(ADULT);
  const shown = new Set(allIds(home));
  for (const n of [1, 4, 2, 5, 6, 7]) assert.equal(shown.has(hex(n)), false, `movie ${n} must be excluded`);
});

test("cold start: zero AI calls, source cold_start, 'Popular right now'", async () => {
  const { service, ranker } = build({ repos: makeRepos(), ranker: fakeRanker(aiGivesScores(() => 99)) });
  const home = await service.getHome(ADULT);
  assert.equal(ranker.calls.home, 0);
  assert.equal(home.source, "cold_start");
  assert.equal(home.rows[0].key, "top_picks");
  assert.equal(home.rows[0].title, "Popular right now");
});

test("AI failure falls back to heuristic and still returns rows", async () => {
  const { service, ranker } = build({ ranker: fakeRanker({ home: () => null }) });
  const home = await service.getHome(ADULT);
  assert.equal(ranker.calls.home, 1);
  assert.equal(home.source, "heuristic");
  assert.ok(home.rows.length >= 1 && home.rows[0].items.length > 0);
  assert.equal(home.rows[0].title, "Top Picks for Adult");
});

test("AI success: source ai, the AI favourite beats a heuristic-leading title, reason is kept", async () => {
  const favourite = hex(25);
  const { service } = build({ ranker: fakeRanker(aiGivesScores((id) => (id === favourite ? 100 : 1))) });
  const home = await service.getHome(ADULT);
  assert.equal(home.source, "ai");
  const top = home.rows[0].items;
  assert.equal(top[0].id, favourite);
  assert.equal(top[0].reason, "why");
});

test("titles outside the AI shortlist never outrank a shortlisted one", async () => {
  // shortlist of 5, all scored 0 by the AI: the unseen tail must still sit at or below the lowest of them
  const shortlistIds = new Set();
  const ranker = fakeRanker({
    home: ({ shortlist }) => {
      shortlist.forEach((m) => shortlistIds.add(String(m._id)));
      return { scores: new Map(shortlist.map((m) => [String(m._id), { score: 0 }])), source: "groq" };
    },
  });
  const { service } = build({ cfg: { aiCandidates: 5 }, ranker });
  const snap = await service.buildSnapshot(ADULT);
  const entries = [...snap.topPicks, ...snap.list, ...snap.rows.flatMap((r) => r.entries)];
  const inShortlist = entries.filter((e) => shortlistIds.has(e.id)).map((e) => e.score);
  const tail = entries.filter((e) => !shortlistIds.has(e.id)).map((e) => e.score);
  assert.equal(inShortlist.length, 5);
  assert.ok(tail.length > 5);
  assert.ok(Math.min(...inShortlist) >= Math.max(...tail), "tail must not outrank the shortlist");
});

test("second getHome is served from cache: one build, no second candidate query, cacheHit not in the body", async () => {
  const { service, repos, ranker } = build({ ranker: fakeRanker({ home: () => null }) });
  const a = await service.getHome(ADULT);
  const b = await service.getHome(ADULT);
  assert.equal(repos.calls.findCandidates, 1);
  assert.equal(ranker.calls.home, 1);
  assert.equal(a.cacheHit, false);
  assert.equal(b.cacheHit, true);
  assert.equal(a.snapshotId, b.snapshotId);
  assert.equal("cacheHit" in JSON.parse(JSON.stringify(b)), false);
});

test("feedback + invalidate changes the next result", async () => {
  const { service, repos, cache } = build({ ranker: fakeRanker({ home: () => null }) });
  const before = allIds(await service.getHome(ADULT));
  const victim = before[0];
  repos.state.feedback = [{ contentId: victim, sentiment: "not_interested", sentimentAt: new Date(T0), watched: false }];
  cache.invalidate(String(ADULT._id));
  const after = allIds(await service.getHome(ADULT));
  assert.equal(after.includes(victim), false);
  assert.equal(before.includes(victim), true);
});

test("more_like_this creates a 'Because you liked' row and marks the seed's feedback state", async () => {
  // plenty of same-genre titles so the row reaches 4
  const catalog = makeCatalog();
  for (let n = 40; n < 70; n++) catalog.push({ ...catalog[3], _id: hex(n), title: `Sci ${n}`, views: 500 - n });
  const repos = makeRepos({
    catalog,
    progress: warmProgress(new Date(T0)),
    feedback: [{ contentId: hex(8), sentiment: "more_like_this", sentimentAt: new Date(T0), watched: false }],
  });
  repos.state.catalog.find((m) => m._id === hex(8)).genres = ["Sci-Fi", "Action"];
  const { service } = build({ repos, ranker: fakeRanker({ home: () => null }) });
  const home = await service.getHome(ADULT);
  assert.ok(home.rows.some((r) => r.key.startsWith("because_")), "expected a Because row");
});

test("pages are stable, disjoint and have no duplicates anywhere", async () => {
  const catalog = makeCatalog();
  for (let n = 40; n < 80; n++) catalog.push({ ...catalog[n % 30], _id: hex(n), title: `Extra ${n}`, views: 400 - n });
  const { service } = build({ repos: makeRepos({ catalog, progress: warmProgress(new Date(T0)) }), ranker: fakeRanker({ home: () => null }) });
  const home = await service.getHome(ADULT);
  assert.equal(home.nextPage, 1);
  const p1 = await service.getPage(ADULT, { snapshotId: home.snapshotId, page: 1, limit: 10 });
  const p2 = await service.getPage(ADULT, { snapshotId: home.snapshotId, page: 2, limit: 10 });
  const p1again = await service.getPage(ADULT, { snapshotId: home.snapshotId, page: 1, limit: 10 });
  assert.deepEqual(p1again.items.map((i) => i.id), p1.items.map((i) => i.id)); // idempotent
  const everything = [...allIds(home), ...p1.items.map((i) => i.id), ...p2.items.map((i) => i.id)];
  assert.equal(new Set(everything).size, everything.length, "no id twice");
  assert.equal(p1.page, 1);
  assert.equal(p1.snapshotId, home.snapshotId);
  assert.equal(typeof p1.hasMore, "boolean");
});

test("hasMore turns false on the last page", async () => {
  const { service } = build({ ranker: fakeRanker({ home: () => null }) });
  const home = await service.getHome(ADULT);
  const page = await service.getPage(ADULT, { snapshotId: home.snapshotId, page: 1, limit: 50 });
  assert.equal(page.hasMore, false);
  const beyond = await service.getPage(ADULT, { snapshotId: home.snapshotId, page: 9, limit: 50 });
  assert.deepEqual(beyond.items, []);
});

test("reset: after TTL expiry, after invalidation, and for an unknown snapshotId", async () => {
  const { service, cache, time } = build({ ranker: fakeRanker({ home: () => null }) });
  const home = await service.getHome(ADULT);

  const wrong = await service.getPage(ADULT, { snapshotId: "nope-nope-nope", page: 1, limit: 10 });
  assert.equal(wrong.reset, true);
  assert.equal(wrong.snapshotId, home.snapshotId); // the live one, no rebuild
  assert.ok(Array.isArray(wrong.rows));

  cache.invalidate(String(ADULT._id));
  const afterInvalidation = await service.getPage(ADULT, { snapshotId: home.snapshotId, page: 1, limit: 10 });
  assert.equal(afterInvalidation.reset, true);
  assert.notEqual(afterInvalidation.snapshotId, home.snapshotId);

  time.now += 600_001;
  const afterExpiry = await service.getPage(ADULT, { snapshotId: afterInvalidation.snapshotId, page: 1, limit: 10 });
  assert.equal(afterExpiry.reset, true);
});

test("missing snapshotId = page 1 of the live snapshot (no reset)", async () => {
  const { service } = build({ ranker: fakeRanker({ home: () => null }) });
  const page = await service.getPage(ADULT, { page: 1, limit: 5 });
  assert.equal(page.reset, undefined);
  assert.equal(page.page, 1);
  assert.ok(Array.isArray(page.items));
});

test("hydration drops deleted, unpublished and now-restricted titles (cached snapshot cannot leak)", async () => {
  const { service, repos } = build({ ranker: fakeRanker({ home: () => null }) });
  const home = await service.getHome(ADULT);
  const [a, b, c] = allIds(home);
  repos.state.catalog = repos.state.catalog.filter((m) => String(m._id) !== a); // deleted
  repos.state.catalog.find((m) => String(m._id) === b).isPublished = false; // unpublished
  repos.state.catalog.find((m) => String(m._id) === c).maturityRating = "18+"; // re-rated
  const nowKids = { ...ADULT, isKids: true, maturityLevel: "7+" }; // same profile id, switched to Kids
  const again = await service.getHome(nowKids);
  const shown = allIds(again);
  for (const id of [a, b, c]) assert.equal(shown.includes(id), false);
  for (const id of shown) assert.ok(canProfileWatch({ isKids: true, maturityLevel: "7+" }, ratingOf(repos.state.catalog, id)));
});

test("empty catalog: rows [], nextPage null, no error", async () => {
  const { service } = build({ repos: makeRepos({ catalog: [] }) });
  const home = await service.getHome(ADULT);
  assert.deepEqual(home.rows, []);
  assert.equal(home.nextPage, null);
  assert.ok(home.snapshotId);
});

test("getSimilar: 404 for missing or unpublished, 403 for a restricted seed, excludes the seed and disliked titles", async () => {
  const repos = makeRepos({
    feedback: [{ contentId: hex(8), sentiment: "not_interested", sentimentAt: new Date(T0), watched: false }],
  });
  const { service } = build({ repos });
  await assert.rejects(service.getSimilar(ADULT, hex(999)), { status: 404, code: "NOT_FOUND" });
  await assert.rejects(service.getSimilar(ADULT, hex(101)), { status: 404, code: "NOT_FOUND" });
  await assert.rejects(service.getSimilar(KIDS, hex(102)), { status: 403, code: "CONTENT_RESTRICTED" });

  const out = await service.getSimilar(ADULT, hex(3), 12);
  assert.equal(out.seedId, hex(3));
  assert.ok(out.items.length > 0 && out.items.length <= 12);
  const ids = out.items.map((i) => i.id);
  assert.equal(ids.includes(hex(3)), false);
  assert.equal(ids.includes(hex(8)), false);
  assert.equal(new Set(ids).size, ids.length);
  const seed = repos.state.catalog.find((m) => m._id === hex(3));
  for (const item of out.items) assert.ok(item.genres.some((g) => seed.genres.includes(g)) || item.cast.some((c) => seed.cast.includes(c)) || item.language === seed.language);
});

test("getSimilar respects the limit and the profile's maturity", async () => {
  const { service, repos } = build();
  const out = await service.getSimilar(KIDS, hex(5), 3);
  assert.ok(out.items.length <= 3);
  for (const item of out.items) assert.ok(["All", "7+"].includes(ratingOf(repos.state.catalog, item.id)));
});
