import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { fakeModel, NOW } = await import("./fakeDb.js");
const { searchSeries, seriesHomeRow } = await import("../services/seriesDiscoveryService.js");
const { listWatchlist, loadWatchable } = await import("../services/watchlistService.js");
const { createRecommendationController } = await import("../controllers/recommendation.controller.js");

const KIDS = { _id: "pr1", isKids: true, maturityLevel: "7+" };
const ADULT = { _id: "pr1", isKids: false, maturityLevel: "All" };
const s = (id, title, extra = {}) => ({ _id: id, title, isPublished: true, maturityRating: "13+", genres: [], views: 0, poster: "p", backdrop: "b", releaseYear: 2020, ...extra });
const world = () => ({
  Series: fakeModel([
    s("s1", "Dark Waters", { genres: ["Thriller"], views: 5 }),
    s("s2", "Dark", { genres: ["Thriller", "Mystery"], views: 1 }),
    s("s3", "Funny Farm", { genres: ["Comedy"], maturityRating: "7+", views: 9 }),
    s("s4", "Hidden Draft", { isPublished: false, genres: ["Thriller"] }),
    s("s5", "No Episodes", { genres: ["Thriller"] }),
    s("s6", "Dark Adult", { genres: ["Thriller"], maturityRating: "18+", views: 50 }),
  ]),
  Season: fakeModel(["s1", "s2", "s3", "s4", "s6"].map((id) => ({ _id: `se-${id}`, series: id, seasonNumber: 1, isPublished: true }))),
  Episode: fakeModel(["s1", "s2", "s3", "s4", "s6"].map((id) => ({ _id: `e-${id}`, series: id, season: `se-${id}`, seasonNumber: 1, episodeNumber: 1, isPublished: true }))),
  PlaybackProgress: fakeModel([]),
  Movie: fakeModel([{ _id: "m1", title: "A Movie", isPublished: true, maturityRating: "All", poster: "p", backdrop: "b", year: 2019 }, { _id: "m2", title: "Adult Movie", isPublished: true, maturityRating: "18+" }]),
  Watchlist: fakeModel([]),
});
const opt = (models) => ({ models, now: NOW });

test("search: exact, prefix, contains order; visibility, maturity and regex escaping", async () => {
  const m = world();
  const adult = await searchSeries(ADULT, "dark", { ...opt(m) });
  assert.deepEqual(adult.map((i) => i.title), ["Dark", "Dark Adult", "Dark Waters"], "exact first; then prefix by views");
  assert.equal(adult.every((i) => i.kind === "series" && i.contentType === "series"), true);
  assert.deepEqual((await searchSeries(KIDS, "dark", opt(m))), [], "Kids see no 13+/18+ titles");
  assert.deepEqual((await searchSeries(ADULT, "thriller", opt(m))).map((i) => i.title).sort(), ["Dark", "Dark Adult", "Dark Waters"], "genre matches too; drafts and episode-less series never");
  assert.deepEqual(await searchSeries(ADULT, ".*", opt(m)), [], "regex characters are escaped");
  assert.deepEqual(await searchSeries(ADULT, "   ", opt(m)), []);
  assert.equal(JSON.stringify(adult).includes("createdBy"), false);
});

test("home row: cold start is popular series; with history it ranks by genre and skips finished / started / listed", async () => {
  const m = world();
  const cold = await seriesHomeRow(ADULT, opt(m));
  assert.equal(cold.key, "series_popular");
  assert.deepEqual(cold.items.map((i) => i.id), ["s6", "s3", "s1", "s2"]);
  m.PlaybackProgress.docs.push({ _id: "p1", profile: "pr1", contentType: "episode", contentId: "e-s1", series: "s1", percent: 100, completed: true, lastPlayedAt: NOW });
  m.Watchlist.docs.push({ _id: "w1", profile: "pr1", series: "s3" });
  const warm = await seriesHomeRow(ADULT, opt(m));
  assert.equal(warm.key, "series_picks");
  assert.deepEqual(warm.items.map((i) => i.id), ["s6", "s2"], "Thriller lovers: finished s1 and listed s3 are skipped; 18+ allowed for 'All'");
  assert.equal(await seriesHomeRow(KIDS, opt(m)).then((r) => r?.items.map((i) => i.id).includes("s6") ?? false), false);
  const empty = world(); empty.Series.docs.length = 0;
  assert.equal(await seriesHomeRow(ADULT, opt(empty)), null);
});

test("watchlist: series 404 when hidden, 403 when restricted (404 first), movies unchanged", async () => {
  const m = world();
  await assert.rejects(loadWatchable("series", "s4", ADULT, opt(m)), (e) => e.status === 404);
  await assert.rejects(loadWatchable("series", "s5", ADULT, opt(m)), (e) => e.status === 404, "no visible episode");
  await assert.rejects(loadWatchable("series", "s1", KIDS, opt(m)), (e) => e.status === 403 && e.code === "CONTENT_RESTRICTED");
  await assert.rejects(loadWatchable("series", "s4", KIDS, opt(m)), (e) => e.status === 404, "hidden beats restricted");
  assert.equal((await loadWatchable("series", "s3", KIDS, opt(m)))._id, "s3");
});

test("watchlist list: movie and series coexist, newest first, kind filter, hidden items omitted not deleted", async () => {
  const m = world();
  const t = (n) => new Date(NOW.getTime() - n * 1000);
  m.Watchlist.docs.push(
    { _id: "w1", profile: "pr1", movie: "m1", addedAt: t(30) },
    { _id: "w2", profile: "pr1", series: "s1", addedAt: t(20) },
    { _id: "w3", profile: "pr1", series: "s4", addedAt: t(10) }, // draft
    { _id: "w4", profile: "pr1", movie: "m2", addedAt: t(5) }, // 18+ movie
    { _id: "w5", profile: "other", series: "s1", addedAt: t(1) },
  );
  const all = await listWatchlist({ _id: "pr1", isKids: false, maturityLevel: "16+" }, opt(m));
  assert.deepEqual(all.items.map((i) => `${i.kind}:${i.id}`), ["series:s1", "movie:m1"], "draft series and 18+ movie omitted; other profile's row ignored");
  assert.equal(all.legacy.length, 1);
  assert.equal(all.legacy[0].movie._id, "m1");
  assert.deepEqual((await listWatchlist(ADULT, { kind: "series", ...opt(m) })).items.map((i) => i.id), ["s1"]);
  assert.deepEqual((await listWatchlist(ADULT, { kind: "movie", ...opt(m) })).items.map((i) => i.id), ["m2", "m1"]);
  assert.equal(m.Watchlist.docs.length, 5, "nothing deleted");
  m.Series.docs[0].isPublished = false;
  assert.equal((await listWatchlist(ADULT, { kind: "series", ...opt(m) })).items.length, 0, "unpublished disappears, row stays");
  m.Series.docs[0].isPublished = true;
  assert.equal((await listWatchlist(ADULT, { kind: "series", ...opt(m) })).items.length, 1, "and comes back on re-publish");
});

test("recommendation controller: series row appended without mutating the cached snapshot; failures are swallowed", async () => {
  const snapshot = { snapshotId: "x", rows: [{ key: "top_picks", title: "T", items: [] }] };
  const service = { getHome: async () => snapshot, search: async () => ({ query: "dark", source: "text", items: [{ id: "m1", title: "Dark Movie", contentType: "movie" }] }) };
  const logger = { info() {}, warn() {} };
  const row = { key: "series_picks", title: "S", items: [{ id: "s2" }] };
  const run = async (c, name, req) => { let body; await c[name](req, { json: (b) => { body = b; } }); return body; };
  const req = { profile: { _id: "pr1" }, validated: { query: { q: "dark", limit: 20 } } };

  const c = createRecommendationController({ service, logger, series: { seriesHomeRow: async () => row, searchSeries: async () => [{ id: "s2", title: "Dark", kind: "series" }, { id: "s1", title: "Dark Waters", kind: "series" }] } });
  const home = await run(c, "getHome", req);
  assert.deepEqual(home.rows.map((r) => r.key), ["top_picks", "series_picks"]);
  assert.equal(snapshot.rows.length, 1, "the cached object is untouched");
  const found = await run(c, "search", req);
  assert.deepEqual(found.items.map((i) => i.id), ["s2", "m1", "s1"], "exact series title first, then movies, then other series");
  assert.deepEqual(found.movies.map((i) => i.id), ["m1"], "legacy movies list kept");
  assert.equal(found.items.find((i) => i.id === "m1").kind, "movie");

  const broken = createRecommendationController({ service, logger, series: { seriesHomeRow: async () => { throw new Error("db"); }, searchSeries: async () => { throw new Error("db"); } } });
  assert.deepEqual((await run(broken, "getHome", req)).rows.map((r) => r.key), ["top_picks"]);
  assert.deepEqual((await run(broken, "search", req)).items.map((i) => i.id), ["m1"]);

  const off = createRecommendationController({ service, logger });
  assert.equal(await run(off, "getHome", req), snapshot, "without series the response is exactly the old one");
});
