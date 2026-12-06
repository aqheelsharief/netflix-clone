import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const nav = await import("../services/episodeNavService.js");
const { catalogModels, NOW, future } = await import("./fakeDb.js");

const e = (s, n) => ({ seasonNumber: s, episodeNumber: n });

test("compareEpisodes orders by season then episode", () => {
  assert.ok(nav.compareEpisodes(e(1, 9), e(2, 1)) < 0);
  assert.ok(nav.compareEpisodes(e(2, 1), e(1, 9)) > 0);
  assert.equal(nav.compareEpisodes(e(1, 2), e(1, 2)), 0);
});

test("pickAfter / pickBefore with unsorted input, rollover, gaps and edges", () => {
  const list = [e(2, 1), e(1, 4), e(1, 1), e(1, 2)];
  assert.deepEqual(nav.pickAfter(list, e(1, 2)), e(1, 4)); // numbering gap (no E3)
  assert.deepEqual(nav.pickAfter(list, e(1, 4)), e(2, 1)); // season rollover
  assert.equal(nav.pickAfter(list, e(2, 1)), null); // last episode
  assert.deepEqual(nav.pickBefore(list, e(2, 1)), e(1, 4));
  assert.equal(nav.pickBefore(list, e(1, 1)), null);
  assert.equal(nav.pickAfter([e(1, 1)], e(1, 1)), null); // single-episode series
  assert.equal(nav.pickBefore([e(1, 1)], e(1, 1)), null);
  assert.equal(nav.pickAfter([], e(1, 1)), null);
});

test("resolveNextEpisode: next in season, gap, rollover, last = null, summary has no videoUrl", async () => {
  const m = catalogModels();
  const ep = (id) => m.Episode.docs.find((d) => d._id === id);
  assert.equal((await nav.resolveNextEpisode(m, ep("a11"), NOW)).id, "a12");
  assert.equal((await nav.resolveNextEpisode(m, ep("a12"), NOW)).id, "a14");
  const rolled = await nav.resolveNextEpisode(m, ep("a14"), NOW);
  assert.equal(rolled.id, "a21");
  assert.deepEqual(Object.keys(rolled).sort(), ["durationSec", "episodeNumber", "id", "seasonNumber", "seriesId", "thumbnail", "title"]);
  assert.equal(await nav.resolveNextEpisode(m, ep("a21"), NOW), null); // season 3 is a draft: never offered
});

test("resolveNextEpisode skips unreleased episodes and hidden seasons", async () => {
  const m = catalogModels();
  const ep = (id) => m.Episode.docs.find((d) => d._id === id);
  ep("a12").releaseDate = future;
  assert.equal((await nav.resolveNextEpisode(m, ep("a11"), NOW)).id, "a14");
  m.Season.docs.find((d) => d._id === "sA2").isPublished = false;
  assert.equal(await nav.resolveNextEpisode(m, ep("a14"), NOW), null);
});

test("resolvePrevEpisode mirrors next", async () => {
  const m = catalogModels();
  const ep = (id) => m.Episode.docs.find((d) => d._id === id);
  assert.equal((await nav.resolvePrevEpisode(m, ep("a21"), NOW)).id, "a14");
  assert.equal((await nav.resolvePrevEpisode(m, ep("a14"), NOW)).id, "a12");
  assert.equal(await nav.resolvePrevEpisode(m, ep("a11"), NOW), null);
});

test("single-episode series: no next, no previous; first episode is itself", async () => {
  const m = catalogModels();
  const b = m.Episode.docs.find((d) => d._id === "b11");
  assert.equal(await nav.resolveNextEpisode(m, b, NOW), null);
  assert.equal(await nav.resolvePrevEpisode(m, b, NOW), null);
  assert.equal((await nav.resolveFirstEpisode(m, "sB", NOW)).id, "b11");
});

test("resolveFirstEpisode: first visible season's first visible episode; null when nothing is visible", async () => {
  const m = catalogModels();
  assert.equal((await nav.resolveFirstEpisode(m, "sA", NOW)).id, "a11");
  m.Episode.docs.find((d) => d._id === "a11").isPublished = false;
  assert.equal((await nav.resolveFirstEpisode(m, "sA", NOW)).id, "a12");
  m.Season.docs.find((d) => d._id === "sA1").isPublished = false;
  assert.equal((await nav.resolveFirstEpisode(m, "sA", NOW)).id, "a21");
  assert.equal(await nav.resolveFirstEpisode(m, "nope", NOW), null);
});
