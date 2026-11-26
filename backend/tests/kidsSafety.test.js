import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { createRecommendationService } = await import("../services/recommendation/recommendationService.js");
const { createSnapshotCache } = await import("../services/recommendation/snapshotCache.js");
const { createAiRanker } = await import("../services/recommendation/aiRanker.js");
const { createFeedbackController } = await import("../controllers/feedback.controller.js");
const { titleRank } = await import("../utils/maturity.js");
import { hex, makeCatalog, makeRepos, fakeRanker, testConfig, silentLogger, warmProgress, KIDS, TEEN, ADULT } from "./recFixtures.js";

/*
| Mixed catalog: ratings All/7+/13+/16+/18+, one with NO rating (100), one unpublished (101), one
| 18+ title "Night Blade" (102). Three profiles. Every layer of doc 4 section 5 is checked.
*/
const catalog = makeCatalog();
for (let n = 300; n < 340; n++) {
  catalog.push({ ...catalog[n % 20], _id: hex(n), title: `Extra ${n}`, maturityRating: ["All", "7+", "13+", "16+", "18+"][n % 5], views: 300 - (n - 300) });
}
const T0 = Date.parse("2026-11-01T00:00:00Z");
const byId = new Map(catalog.map((m) => [String(m._id), m]));
const UNRATED = hex(100);
const UNPUBLISHED = hex(101);
const ADULT_TITLE = hex(102);

const build = ({ profileProgress, ranker } = {}) => {
  const repos = makeRepos({ catalog, progress: profileProgress ?? warmProgress(new Date(T0)) });
  const config = testConfig();
  const clock = () => T0;
  const cache = createSnapshotCache({ ttlMs: config.cacheTtlMs, clock });
  const service = createRecommendationService({ repos, aiRanker: ranker ?? fakeRanker(), cache, config, clock, logger: silentLogger });
  return { service, cache, repos };
};

const PROFILES = [
  { name: "Kids", profile: KIDS, cap: 7 },
  { name: "Teen (13+)", profile: TEEN, cap: 13 },
  { name: "All", profile: ADULT, cap: 18 },
];

// everything a profile can be served through home, page 1, page 2, similar and search
const collectServed = async (service, profile) => {
  const served = [];
  const home = await service.getHome(profile);
  served.push(...home.rows.flatMap((r) => r.items));
  for (const page of [1, 2]) served.push(...(await service.getPage(profile, { snapshotId: home.snapshotId, page, limit: 3 })).items);
  served.push(...(await service.getSimilar(profile, hex(5), 24)).items); // kids-safe seed
  for (const q of ["night", "movie", "extra", "action", "unrated", "hidden"]) served.push(...(await service.search(profile, { query: q, limit: 50 })).items);
  return served;
};

for (const { name, profile, cap } of PROFILES) {
  test(`${name}: nothing above ${cap}, nothing unrated, nothing unpublished — home, pages 1+2, similar, search`, async () => {
    const { service } = build({ ranker: fakeRanker({ home: ({ shortlist }) => ({ scores: new Map(shortlist.map((m) => [String(m._id), { score: 90 }])), source: "groq" }), search: ({ candidates }) => candidates.map((c) => String(c._id)) }) });
    const served = await collectServed(service, profile);
    assert.ok(served.length > 10, "the scenario must actually serve titles");
    for (const item of served) {
      assert.ok(titleRank(item.maturityRating) <= cap, `${item.title} (${item.maturityRating}) above cap ${cap}`);
      assert.ok(item.maturityRating, "unrated title served");
      assert.notEqual(item.id, UNRATED);
      assert.notEqual(item.id, UNPUBLISHED);
    }
  });
}

test("'All' profile: adult titles CAN appear (the filter is not over-blocking); unpublished never", async () => {
  const { service } = build();
  const served = await collectServed(service, ADULT);
  assert.ok(served.some((i) => i.id === ADULT_TITLE), "18+ title should be reachable");
  assert.equal(served.some((i) => i.id === UNPUBLISHED), false);
});

test("similar with an ADULT seed: Kids 403, Teen 403, All ok", async () => {
  const { service } = build();
  await assert.rejects(service.getSimilar(KIDS, ADULT_TITLE), { status: 403, code: "CONTENT_RESTRICTED" });
  await assert.rejects(service.getSimilar(TEEN, ADULT_TITLE), { status: 403, code: "CONTENT_RESTRICTED" });
  assert.equal((await service.getSimilar(ADULT, ADULT_TITLE)).seedId, ADULT_TITLE);
});

test("similar with a KIDS seed works for everyone", async () => {
  const { service } = build();
  for (const { profile } of PROFILES) assert.equal((await service.getSimilar(profile, hex(5))).seedId, hex(5));
});

test("similar with an unrated seed is restricted for Kids and Teen (unknown = 18)", async () => {
  const { service } = build();
  await assert.rejects(service.getSimilar(KIDS, UNRATED), { status: 403 });
  await assert.rejects(service.getSimilar(TEEN, UNRATED), { status: 403 });
});

test("feedback on an adult id: Kids 403, Teen 403, All 200", async () => {
  const MovieModel = { findById: (id) => ({ select: () => ({ lean: async () => byId.get(String(id)) ?? null }) }) };
  const rows = new Map();
  const store = {
    find: async (k) => rows.get(`${k.profile}|${k.contentId}`) ?? null,
    upsert: async (k, fields, { user }) => (rows.set(`${k.profile}|${k.contentId}`, { ...k, user, ...fields }), rows.get(`${k.profile}|${k.contentId}`)),
    delete: async () => {},
    list: async () => [],
  };
  const { setFeedback } = createFeedbackController({ MovieModel, store, invalidation: { onFeedbackChanged() {} } });
  const send = (profile) => setFeedback({ user: { _id: "u" }, profile, validated: { body: { contentId: ADULT_TITLE, contentType: "movie", action: "more_like_this" } } }, { json() {} });
  await assert.rejects(send(KIDS), { status: 403, code: "CONTENT_RESTRICTED" });
  await assert.rejects(send(TEEN), { status: 403, code: "CONTENT_RESTRICTED" });
  await send(ADULT);
  assert.equal(rows.size, 1); // and the rejected calls wrote nothing
});

test("LAYER 2 in isolation: a cached snapshot that contains adult ids is cleaned at serve time for a Kids profile", async () => {
  const { service, cache } = build();
  const entry = (id) => ({ id, score: 0.9, matchPct: 90 });
  cache.set(String(KIDS._id), {
    ver: 0,
    snapshotId: "poisoned1",
    profileId: String(KIDS._id),
    createdAt: new Date(T0).toISOString(),
    source: "heuristic",
    topPicks: [entry(ADULT_TITLE), entry(hex(5)), entry(UNRATED), entry(UNPUBLISHED)],
    rows: [{ key: "because_watched_x", seed: { id: hex(5), title: "x" }, entries: [entry(ADULT_TITLE), entry(hex(10))] }],
    list: [entry(ADULT_TITLE), entry(hex(15))],
    feedback: {},
  });
  const home = await service.getHome(KIDS);
  assert.equal(home.snapshotId, "poisoned1"); // really served from the poisoned cache
  const ids = home.rows.flatMap((r) => r.items.map((i) => i.id));
  assert.deepEqual(ids.sort(), [hex(5), hex(10)].sort());
  const page = await service.getPage(KIDS, { snapshotId: "poisoned1", page: 1, limit: 10 });
  assert.deepEqual(page.items.map((i) => i.id), [hex(15)]);
});

test("LAYER 3 in isolation: a Groq reply naming an adult id outside the shortlist never reaches the output", async () => {
  const kidsProgress = [
    { contentId: hex(5), status: "completed", percent: 100, lastPlayedAt: new Date(T0 - 86_400_000) },
    { contentId: hex(6), status: "completed", percent: 100, lastPlayedAt: new Date(T0 - 2 * 86_400_000) },
  ];
  const seenCandidates = [];
  const client = {
    chat: {
      completions: {
        create: async (body) => {
          const { CANDIDATES } = JSON.parse(body.messages[1].content);
          seenCandidates.push(...CANDIDATES.map((c) => c.id));
          const rankings = [{ id: ADULT_TITLE, score: 100, reason: "adult pick" }, { id: UNRATED, score: 100, reason: "x" }, ...CANDIDATES.map((c) => ({ id: c.id, score: 50, reason: "ok" }))];
          return { choices: [{ message: { content: JSON.stringify({ rankings }) } }], usage: { total_tokens: 1 } };
        },
      },
    },
  };
  const ranker = createAiRanker({ getClient: () => client, config: testConfig(), clock: () => T0, logger: silentLogger });
  const { service } = build({ profileProgress: kidsProgress, ranker });
  const home = await service.getHome(KIDS);
  assert.equal(home.source, "ai");
  assert.equal(seenCandidates.includes(ADULT_TITLE), false, "the model must never even see an adult title");
  const ids = home.rows.flatMap((r) => r.items.map((i) => i.id));
  assert.equal(ids.includes(ADULT_TITLE), false);
  assert.equal(ids.includes(UNRATED), false);
});

test("a profile switched to Kids is re-checked even if its old snapshot was a 18+ list (same id, new rules)", async () => {
  const { service } = build();
  const asAdult = await service.getHome(ADULT);
  assert.ok(asAdult.rows.flatMap((r) => r.items).some((i) => titleRank(i.maturityRating) > 7));
  const nowKids = { ...ADULT, isKids: true, maturityLevel: "7+" };
  const asKids = await service.getHome(nowKids); // served from the same cache entry
  for (const item of asKids.rows.flatMap((r) => r.items)) assert.ok(titleRank(item.maturityRating) <= 7);
});
