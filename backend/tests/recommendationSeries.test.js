import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { fakeModel, NOW } = await import("./fakeDb.js");
const { fetchSeriesCandidates, fetchSeriesByIds, mergeByViews } = await import("../services/recommendation/seriesSource.js");
const { createRecommendationService } = await import("../services/recommendation/recommendationService.js");
const { createSnapshotCache } = await import("../services/recommendation/snapshotCache.js");
const { createRecommendationController } = await import("../controllers/recommendation.controller.js");
const { hex, makeRepos, fakeRanker, testConfig, silentLogger, warmProgress, KIDS, ADULT } = await import("./recFixtures.js");

const S = (n, extra = {}) => ({ _id: hex(500 + n), title: `Show ${n}`, isPublished: true, maturityRating: "All", genres: ["Comedy"], cast: [], views: 2000 + n, releaseYear: 2024, language: "English", ...extra });
const world = () => {
  const shows = [S(1), S(2, { maturityRating: "18+" }), S(3), S(4, { isPublished: false })];
  return {
    Series: fakeModel(shows),
    // show 3 has no season/episode, so there is nothing to watch
    Season: fakeModel([1, 2, 4].map((n) => ({ _id: `se${n}`, series: hex(500 + n), seasonNumber: 1, isPublished: true }))),
    Episode: fakeModel([1, 2, 4].map((n) => ({ _id: `e${n}`, series: hex(500 + n), season: `se${n}`, seasonNumber: 1, episodeNumber: 1, isPublished: true }))),
  };
};

test("series candidates: visibility, maturity, exclusion", async () => {
  const models = world();
  const ids = async (profile, exclusion) => (await fetchSeriesCandidates(models, profile, exclusion, { now: NOW })).map((t) => t._id).sort();
  assert.deepEqual(await ids(ADULT), [hex(501), hex(502)]);
  assert.deepEqual(await ids(KIDS), [hex(501)]);
  assert.deepEqual(await ids(ADULT, new Set([`movie:${hex(501)}`])), [hex(502)]);
  const byId = await fetchSeriesByIds(models, [hex(501), hex(503)], { now: NOW });
  assert.deepEqual(byId.map((t) => [t.contentType, t.isPublished, t.year]), [["series", true, 2024], ["series", false, 2024]]);
});

const serviceWith = (models, feedback = []) => {
  const base = makeRepos({ progress: warmProgress(), feedback });
  const repos = {
    ...base,
    getMoviesByIds: async (ids) => [...(await base.getMoviesByIds(ids)), ...(await fetchSeriesByIds(models, ids.map(String), { now: NOW }))],
    findCandidates: async (profile, exclusion, { cap }) =>
      mergeByViews(await base.findCandidates(profile, exclusion, { cap }), await fetchSeriesCandidates(models, profile, exclusion, { cap, now: NOW }), cap),
  };
  const config = testConfig();
  return createRecommendationService({ repos, aiRanker: fakeRanker(), cache: createSnapshotCache({ ttlMs: config.cacheTtlMs, maxEntries: 10 }), config, logger: silentLogger });
};
const items = (home) => home.rows.flatMap((r) => r.items);

test("engine ranks series with movies; Kids and not_interested still hold", async () => {
  const models = world();
  const adult = items(await serviceWith(models).getHome(ADULT));
  assert.equal(adult.find((i) => i.id === hex(501))?.contentType, "series");
  assert.ok(adult.some((i) => i.contentType === "movie"));
  const kids = items(await serviceWith(models).getHome(KIDS));
  assert.ok(!kids.some((i) => i.id === hex(502)), "18+ series never reaches Kids");
  const hidden = items(await serviceWith(models, [{ contentId: hex(501), sentiment: "not_interested", sentimentAt: new Date(), watched: false }]).getHome(ADULT));
  assert.ok(!hidden.some((i) => i.id === hex(501)));
  const similar = await serviceWith(models).getSimilar(ADULT, hex(501), 5);
  assert.equal(similar.seedId, hex(501));
});

test("home: the extra series row never repeats a title already shown", async () => {
  const service = { getHome: async () => ({ rows: [{ key: "top_picks", items: [{ id: "s1" }] }] }) };
  const run = async (rowIds) => {
    const series = { seriesHomeRow: async () => ({ key: "series_picks", items: rowIds.map((id) => ({ id })) }) };
    let body;
    await createRecommendationController({ service, series, logger: silentLogger }).getHome({ profile: { _id: "p" } }, { json: (b) => (body = b) });
    return body.rows;
  };
  assert.deepEqual((await run(["s1", "s2"]))[1].items, [{ id: "s2" }]);
  assert.equal((await run(["s1"])).length, 1);
});
