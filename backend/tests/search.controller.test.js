import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { createRecommendationController } = await import("../controllers/recommendation.controller.js");
const { createRecommendationService } = await import("../services/recommendation/recommendationService.js");
const { createSnapshotCache } = await import("../services/recommendation/snapshotCache.js");
import { hex, makeCatalog, makeRepos, fakeRanker, testConfig, silentLogger, KIDS, ADULT } from "./recFixtures.js";

const setup = ({ ranker = fakeRanker(), catalog } = {}) => {
  const repos = makeRepos({ catalog });
  const config = testConfig();
  const cache = createSnapshotCache({ ttlMs: config.cacheTtlMs });
  const service = createRecommendationService({ repos, aiRanker: ranker, cache, config, logger: silentLogger });
  const controller = createRecommendationController({ service, logger: silentLogger });
  const call = async (profile, q, limit = 20) => {
    let body;
    await controller.search({ profile, validated: { query: { q, limit } } }, { json: (b) => (body = b) });
    return body;
  };
  return { call, repos, ranker };
};
const ids = (body) => body.items.map((i) => i.id);

// "Movie 1" ... matches by title; "Movie 1" also matches Movie 10..19, so use a stable broad query.
test("AI ok: AI order first, skipped shortlist ids next, remaining matches last", async () => {
  const ranker = fakeRanker({ search: ({ candidates }) => [String(candidates[5]._id), String(candidates[2]._id)] });
  const { call, repos } = setup({ ranker });
  const text = await setup().call(ADULT, "movie"); // text order (no AI)
  const body = await call(ADULT, "movie");
  assert.equal(body.source, "ai");
  const order = ids(body);
  assert.equal(order[0], ids(text)[5]);
  assert.equal(order[1], ids(text)[2]);
  assert.deepEqual([...order].sort(), [...ids(text)].sort()); // nothing removed, nothing added
  assert.deepEqual(order.slice(2), ids(text).filter((id) => id !== order[0] && id !== order[1])); // rest keeps text order
  assert.ok(repos.state.catalog.length > 0);
});

test("AI null -> source text, text order, still 200", async () => {
  const { call } = setup({ ranker: fakeRanker({ search: () => null }) });
  const body = await call(ADULT, "movie");
  assert.equal(body.source, "text");
  assert.ok(body.items.length > 0);
});

test("AI returns an id outside the shortlist (even an adult one) -> ignored", async () => {
  const ranker = fakeRanker({ search: () => [hex(102), "c".repeat(24), hex(3)] });
  const { call } = setup({ ranker });
  const body = await call(KIDS, "movie");
  assert.equal(ids(body).includes(hex(102)), false);
  assert.equal(ids(body).includes("c".repeat(24)), false);
});

test("only the first 40 matches are shortlisted for the AI; matches beyond them are appended, never lost", async () => {
  const catalog = makeCatalog();
  for (let n = 200; n < 260; n++) catalog.push({ ...catalog[0], _id: hex(n), title: `Bulk ${n}`, maturityRating: "All", views: 10 });
  let seen;
  const ranker = fakeRanker({ search: ({ candidates }) => ((seen = candidates.length), []) });
  const { call } = setup({ ranker, catalog });
  const body = await call(ADULT, "bulk", 50);
  assert.equal(seen, 40);
  assert.equal(body.items.length, 50);
});

test("Kids profile never gets an adult, unrated or unpublished title", async () => {
  const { call } = setup({ ranker: fakeRanker({ search: ({ candidates }) => candidates.map((c) => String(c._id)) }) });
  for (const q of ["night", "blade", "unrated", "hidden", "action", "movie"]) {
    const body = await call(KIDS, q);
    for (const item of body.items) assert.ok(["All", "7+"].includes(item.maturityRating), `${q}: ${item.title} ${item.maturityRating}`);
    assert.equal(ids(body).includes(hex(100)), false);
    assert.equal(ids(body).includes(hex(101)), false);
  }
});

test("empty result -> 200 with items []", async () => {
  const { call } = setup();
  assert.deepEqual(await call(ADULT, "zzzz-no-such-title"), { query: "zzzz-no-such-title", source: "text", items: [] });
});

test("special characters in q never throw", async () => {
  const { call } = setup();
  for (const q of ["(", "[a-", ".*", "$where", "\\", "a|b", "+++", "{1,", "\u0000", "'; drop"]) {
    const body = await call(ADULT, q);
    assert.ok(Array.isArray(body.items));
  }
});

test("limit caps the output; no videoUrl, no score internals", async () => {
  const { call } = setup();
  const body = await call(ADULT, "movie", 3);
  assert.equal(body.items.length, 3);
  assert.equal(JSON.stringify(body).includes("secret-"), false);
  for (const item of body.items) assert.equal("score" in item, false);
});
