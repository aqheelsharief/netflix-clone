import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { buildContinueWatching } = await import("../services/continueWatchingService.js");
const { fakeModel, catalogModels, NOW, DAY, future } = await import("./fakeDb.js");

const P = { _id: "p1", isKids: false, maturityLevel: "All" };
const KIDS = { _id: "k1", isKids: true, maturityLevel: "7+" };
const t = (minutesAgo) => new Date(NOW.getTime() - minutesAgo * 60000);
const ep = (o) => ({ profile: "p1", contentType: "episode", series: "sA", hidden: false, completed: false, positionSec: 120, durationSec: 1000, percent: 12, lastPlayedAt: t(10), ...o });
const mv = (o) => ({ profile: "p1", contentType: "movie", hidden: false, completed: false, positionSec: 300, durationSec: 6000, percent: 5, lastPlayedAt: t(20), ...o });
const movies = [
  { _id: "m1", title: "Film One", poster: "p", backdrop: "b", maturityRating: "13+", isPublished: true, videoUrl: "/secret" },
  { _id: "m2", title: "Film Two", poster: "p", backdrop: "b", maturityRating: "All", isPublished: true },
  { _id: "m3", title: "Draft", poster: "p", backdrop: "b", maturityRating: "All", isPublished: false },
];
const build = (rows, profile = P, opts = {}) =>
  buildContinueWatching({ ...catalogModels(), Movie: fakeModel(movies), PlaybackProgress: fakeModel(rows) }, profile, { now: NOW, limit: 20, ...opts });

test("unfinished movie shown, finished and hidden movies not; progress under the minimum is not shown", async () => {
  const items = await build([
    mv({ contentId: "m1" }),
    mv({ contentId: "m2", completed: true, percent: 95 }),
    mv({ contentId: "m2", profile: "p1", hidden: true, completed: false, contentType: "movie" }),
  ]);
  assert.deepEqual(items.map((i) => i.id), ["m1"]);
  assert.equal(items[0].kind, "movie");
  assert.equal(items[0].movie.title, "Film One");
  assert.deepEqual(Object.keys(items[0].progress).sort(), ["durationSec", "lastPlayedAt", "percent", "positionSec"]);
  assert.deepEqual(await build([mv({ contentId: "m1", positionSec: 3 })]), []);
});

test("unpublished movie never appears", async () => {
  assert.deepEqual(await build([mv({ contentId: "m3" })]), []);
});

test("series with an unfinished episode shows it at the saved position", async () => {
  const [item] = await build([ep({ contentId: "a12", positionSec: 240 })]);
  assert.equal(item.kind, "series");
  assert.equal(item.id, "sA");
  assert.equal(item.title, "Alpha");
  assert.deepEqual(item.resume, { episodeId: "a12", seasonNumber: 1, episodeNumber: 2, episodeTitle: "E1.2", thumbnail: "t", positionSec: 240, isNext: false });
  assert.equal(item.progress.positionSec, 240);
});

test("finished episode becomes the NEXT episode at 0", async () => {
  const [item] = await build([ep({ contentId: "a14", completed: true, percent: 97 })]);
  assert.deepEqual([item.resume.episodeId, item.resume.positionSec, item.resume.isNext, item.progress.percent], ["a21", 0, true, 0]);
});

test("finished LAST episode omits the series", async () => {
  assert.deepEqual(await build([ep({ contentId: "a21", completed: true })]), []);
});

test("newest episode no longer visible: falls back to the previous visible row", async () => {
  const mk = () => ({ ...catalogModels(), Movie: fakeModel(movies), PlaybackProgress: fakeModel([ep({ contentId: "a21", lastPlayedAt: t(5) }), ep({ contentId: "a12", lastPlayedAt: t(30), positionSec: 99 })]) });
  const [newest] = await buildContinueWatching(mk(), P, { now: NOW });
  assert.equal(newest.resume.episodeId, "a21");
  const m = mk();
  m.Episode.docs.find((d) => d._id === "a21").releaseDate = future;
  const [fallback] = await buildContinueWatching(m, P, { now: NOW });
  assert.equal(fallback.resume.episodeId, "a12");
  assert.equal(fallback.resume.positionSec, 99);
});

test("a series whose newest row is hidden is skipped (hiding a series hides all of it)", async () => {
  assert.deepEqual(await build([ep({ contentId: "a12", hidden: true }), ep({ contentId: "a11", hidden: true, lastPlayedAt: t(50) })]), []);
  // an older visible row must NOT resurface when the newest one is hidden
  assert.deepEqual(await build([ep({ contentId: "a12", hidden: true }), ep({ contentId: "a11", lastPlayedAt: t(50) })]), []);
});

test("an un-hidden newest row brings the series back", async () => {
  const items = await build([ep({ contentId: "a12", hidden: false }), ep({ contentId: "a11", hidden: true, lastPlayedAt: t(50) })]);
  assert.equal(items[0].resume.episodeId, "a12");
});

test("16+ series never appears for a Kids profile (and does for an adult profile)", async () => {
  const rows = [ep({ profile: "k1", series: "sB", contentId: "b11" }), ep({ profile: "k1", series: "sA", contentId: "a11" })];
  assert.deepEqual((await build(rows, KIDS)).map((i) => i.id), []); // sA is 13+, sB is 16+: neither for Kids
  const adult = await build([ep({ series: "sB", contentId: "b11" })], P);
  assert.deepEqual(adult.map((i) => i.id), ["sB"]);
});

test("ordering by lastPlayedAt across movies and series; limit respected", async () => {
  const rows = [
    mv({ contentId: "m1", lastPlayedAt: t(60) }),
    ep({ contentId: "a11", lastPlayedAt: t(30) }),
    mv({ contentId: "m2", lastPlayedAt: t(5) }),
  ];
  assert.deepEqual((await build(rows)).map((i) => i.id), ["m2", "sA", "m1"]);
  assert.deepEqual((await build(rows, P, { limit: 2 })).map((i) => i.id), ["m2", "sA"]);
});

test("two profiles on one account never see each other's rows", async () => {
  const rows = [ep({ profile: "p2", contentId: "a11" }), mv({ profile: "p2", contentId: "m1" }), ep({ contentId: "a12", series: "sA" })];
  const items = await build(rows, P);
  assert.equal(items.length, 1);
  assert.equal(items[0].resume.episodeId, "a12");
  assert.deepEqual(await build(rows, { _id: "nobody", isKids: false, maturityLevel: "All" }), []);
});

test("one card per series even with many episode rows; deleted episodes are skipped", async () => {
  const items = await build([
    ep({ contentId: "a11", lastPlayedAt: t(40) }), ep({ contentId: "a12", lastPlayedAt: t(30) }), ep({ contentId: "gone", lastPlayedAt: t(1) }),
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0].resume.episodeId, "a12");
});
