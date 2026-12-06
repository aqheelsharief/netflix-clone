import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { releasedFilter, seriesViewerFilter, isVisible, loadVisibleEpisode, loadVisibleSeries, listVisibleSeasons, listVisibleEpisodes, attachEpisodeCounts } =
  await import("../services/visibilityService.js");
const { matches, catalogModels, NOW, past, future } = await import("./fakeDb.js");

const S = (o = {}) => ({ _id: "s", isPublished: true, ...o });
const Se = (o = {}) => ({ _id: "se", series: "s", isPublished: true, releaseDate: null, ...o });
const E = (o = {}) => ({ _id: "e", series: "s", season: "se", isPublished: true, releaseDate: null, ...o });

test("isVisible: matrix of published flags and release dates", () => {
  const cases = [
    [E(), Se(), S(), true],
    [E({ isPublished: false }), Se(), S(), false],
    [E(), Se({ isPublished: false }), S(), false],
    [E(), Se(), S({ isPublished: false }), false],
    [E({ releaseDate: future }), Se(), S(), false],
    [E({ releaseDate: past }), Se(), S(), true],
    [E({ releaseDate: NOW }), Se(), S(), true], // exactly now counts as released
    [E(), Se({ releaseDate: future }), S(), false],
    [E(), Se({ releaseDate: past }), S(), true],
    [E(), Se(), null, false],
    [E(), null, S(), false],
    [null, Se(), S(), false],
  ];
  for (const [e, se, s, want] of cases) assert.equal(isVisible(e, se, s, NOW), want, JSON.stringify([e, se, s]));
});

test("isVisible: documents that do not belong together are not visible", () => {
  assert.equal(isVisible(E({ season: "other" }), Se(), S(), NOW), false);
  assert.equal(isVisible(E({ series: "x" }), Se(), S(), NOW), false);
  assert.equal(isVisible(E(), Se({ series: "x" }), S(), NOW), false);
});

test("releasedFilter has the documented shape and matches only released + published docs", () => {
  assert.deepEqual(releasedFilter(NOW), { isPublished: true, $or: [{ releaseDate: null }, { releaseDate: { $lte: NOW } }] });
  const f = releasedFilter(NOW);
  assert.equal(matches({ isPublished: true }, f), true); // missing releaseDate
  assert.equal(matches({ isPublished: true, releaseDate: null }, f), true);
  assert.equal(matches({ isPublished: true, releaseDate: past }, f), true);
  assert.equal(matches({ isPublished: true, releaseDate: future }, f), false);
  assert.equal(matches({ isPublished: false, releaseDate: past }, f), false);
});

test("seriesViewerFilter: published + maturity", () => {
  assert.deepEqual(seriesViewerFilter({ isKids: false, maturityLevel: "All" }), { isPublished: true });
  assert.deepEqual(seriesViewerFilter({ isKids: true }), { isPublished: true, maturityRating: { $in: ["All", "7+"] } });
});

test("loadVisibleEpisode: visible chain, draft season, unpublished series, future date, unknown id", async () => {
  const m = catalogModels();
  assert.equal((await loadVisibleEpisode(m, "a11", NOW)).series._id, "sA");
  assert.equal(await loadVisibleEpisode(m, "a31", NOW), null); // season 3 is a draft
  assert.equal(await loadVisibleEpisode(m, "c11", NOW), null); // series C unpublished
  assert.equal(await loadVisibleEpisode(m, "nope", NOW), null);
  m.Episode.docs.find((d) => d._id === "a12").releaseDate = future;
  assert.equal(await loadVisibleEpisode(m, "a12", NOW), null);
  m.Episode.docs.find((d) => d._id === "a12").releaseDate = past;
  assert.ok(await loadVisibleEpisode(m, "a12", NOW));
});

test("unpublishing a series hides children WITHOUT changing their own flags; republish restores", async () => {
  const m = catalogModels();
  const before = JSON.stringify([m.Season.docs, m.Episode.docs]);
  m.Series.docs.find((d) => d._id === "sA").isPublished = false;
  assert.equal(await loadVisibleEpisode(m, "a11", NOW), null);
  assert.equal(await loadVisibleSeries(m, "sA"), null);
  assert.equal(JSON.stringify([m.Season.docs, m.Episode.docs]), before);
  m.Series.docs.find((d) => d._id === "sA").isPublished = true;
  assert.ok(await loadVisibleEpisode(m, "a11", NOW));
});

test("loadVisibleSeries: published or null", async () => {
  const m = catalogModels();
  assert.equal((await loadVisibleSeries(m, "sA"))._id, "sA");
  assert.equal(await loadVisibleSeries(m, "sC"), null);
  assert.equal(await loadVisibleSeries(m, "zzz"), null);
});

test("listVisibleSeasons: ordered, counts, drops draft and empty seasons", async () => {
  const m = catalogModels();
  const seasons = await listVisibleSeasons(m, "sA", NOW);
  assert.deepEqual(seasons.map((s) => [s.seasonNumber, s.episodeCount]), [[1, 3], [2, 1]]);
  // a season with zero released episodes is dropped
  m.Episode.docs.find((d) => d._id === "a21").releaseDate = future;
  assert.deepEqual((await listVisibleSeasons(m, "sA", NOW)).map((s) => s.seasonNumber), [1]);
  assert.deepEqual(await listVisibleSeasons(m, "nope", NOW), []);
});

test("attachEpisodeCounts is pure", () => {
  const out = attachEpisodeCounts([{ _id: "a" }, { _id: "b" }], [{ _id: "a", n: 2 }]);
  assert.deepEqual(out, [{ _id: "a", episodeCount: 2 }]);
});

test("listVisibleEpisodes: order, pagination, no videoUrl selection needed, future episodes hidden", async () => {
  const m = catalogModels();
  const season = m.Season.docs.find((d) => d._id === "sA1");
  m.Episode.docs.find((d) => d._id === "a12").releaseDate = future;
  const all = await listVisibleEpisodes(m, season, { page: 1, limit: 50, now: NOW });
  assert.deepEqual(all.episodes.map((e) => e.episodeNumber), [1, 4]);
  assert.deepEqual(all.pagination, { page: 1, limit: 50, total: 2, totalPages: 1 });
  const p2 = await listVisibleEpisodes(m, season, { page: 2, limit: 1, now: NOW });
  assert.deepEqual(p2.episodes.map((e) => e.episodeNumber), [4]);
  assert.equal(p2.pagination.totalPages, 2);
});
