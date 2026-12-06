import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const svc = await import("../services/progressService.js");
const { fakeModel, catalogModels, NOW, DAY, future } = await import("./fakeDb.js");

const P = { _id: "p1" };
const row = (o) => ({ profile: "p1", contentType: "episode", series: "sA", hidden: false, completed: false, positionSec: 100, durationSec: 1000, percent: 10, lastPlayedAt: new Date(NOW.getTime() - DAY), ...o });
const models = (rows = [], extra = {}) => ({ ...catalogModels(), PlaybackProgress: fakeModel(rows), ViewEvent: fakeModel([]), ...extra });

test("resumePositionFor: none/completed -> 0; saved position; never closer than 5s to the end", () => {
  assert.equal(svc.resumePositionFor(null), 0);
  assert.equal(svc.resumePositionFor(undefined), 0);
  assert.equal(svc.resumePositionFor({ completed: true, positionSec: 990, durationSec: 1000 }), 0);
  assert.equal(svc.resumePositionFor({ completed: false, positionSec: 120, durationSec: 1000 }), 120);
  assert.equal(svc.resumePositionFor({ completed: false, positionSec: 999, durationSec: 1000 }), 995);
  assert.equal(svc.resumePositionFor({ completed: false, positionSec: 996, durationSec: 1000 }), 995);
  assert.equal(svc.resumePositionFor({ completed: false, positionSec: 3, durationSec: 4 }), 0); // tiny video
});

test("getProgressMap: one query, keyed by episode id, only this profile", async () => {
  const m = models([
    row({ contentId: "a11", positionSec: 50, percent: 5 }),
    row({ contentId: "a12", completed: true, percent: 95 }),
    row({ contentId: "a11", profile: "other", positionSec: 999 }),
  ]);
  const map = await svc.getProgressMap(m, "p1", ["a11", "a12", "a14"]);
  assert.equal(map.size, 2);
  assert.deepEqual(map.get("a11"), { positionSec: 50, durationSec: 1000, percent: 5, completed: false });
  assert.equal(map.get("a12").completed, true);
  assert.equal(map.has("a14"), false);
  assert.equal((await svc.getProgressMap(m, "p1", [])).size, 0);
});

test("getSeriesResume: unfinished episode -> resume at the saved position", async () => {
  const m = models([row({ contentId: "a12", positionSec: 120 })]);
  const r = await svc.getSeriesResume(m, P, "sA", NOW);
  assert.equal(r.episode.id, "a12");
  assert.equal(r.positionSec, 120);
  assert.equal(r.isNext, false);
  assert.equal(r.hasProgress, true);
});

test("getSeriesResume: completed -> next episode at 0; season rollover", async () => {
  let r = await svc.getSeriesResume(models([row({ contentId: "a11", completed: true, percent: 96 })]), P, "sA", NOW);
  assert.deepEqual([r.episode.id, r.positionSec, r.isNext], ["a12", 0, true]);
  r = await svc.getSeriesResume(models([row({ contentId: "a14", completed: true })]), P, "sA", NOW);
  assert.deepEqual([r.episode.id, r.isNext], ["a21", true]);
});

test("getSeriesResume: completed last episode -> finished, first episode, watch again", async () => {
  const r = await svc.getSeriesResume(models([row({ contentId: "a21", completed: true })]), P, "sA", NOW);
  assert.equal(r.finished, true);
  assert.equal(r.episode.id, "a11");
  assert.equal(r.positionSec, 0);
});

test("getSeriesResume: no rows -> first episode, hasProgress false; no visible episode -> null", async () => {
  const r = await svc.getSeriesResume(models([]), P, "sA", NOW);
  assert.deepEqual([r.episode.id, r.hasProgress, r.positionSec], ["a11", false, 0]);
  const m = models([]);
  m.Season.docs.forEach((s) => { s.isPublished = false; });
  assert.equal(await svc.getSeriesResume(m, P, "sA", NOW), null);
});

test("getSeriesResume: hidden latest episode falls back to the older visible row; another profile's rows ignored", async () => {
  const m = models([
    row({ contentId: "a21", lastPlayedAt: new Date(NOW.getTime() - 1000), positionSec: 10 }),
    row({ contentId: "a12", lastPlayedAt: new Date(NOW.getTime() - 5000), positionSec: 77 }),
    row({ contentId: "a11", profile: "p2", lastPlayedAt: new Date(NOW.getTime() - 10), positionSec: 5 }),
  ]);
  m.Episode.docs.find((d) => d._id === "a21").releaseDate = future; // newest row's episode is no longer visible
  const r = await svc.getSeriesResume(m, P, "sA", NOW);
  assert.deepEqual([r.episode.id, r.positionSec], ["a12", 77]);
});

test("getSeriesResume: rows hidden from Continue Watching still resume", async () => {
  const m = models([row({ contentId: "a12", hidden: true, positionSec: 300 })]);
  assert.equal((await svc.getSeriesResume(m, P, "sA", NOW)).positionSec, 300);
});

test("saveProgress stamps series on episode rows; callers without it behave as before", async () => {
  const rows = new Map();
  const store = {
    updateIfNotNewer: async () => null,
    find: async () => null,
    create: async (doc) => { rows.set("k", doc); return doc; },
  };
  const base = { user: "u", profile: "p1", contentId: "a11", positionSec: 60, durationSec: 1000 };
  await svc.saveProgress(store, { ...base, contentType: "episode", series: "sA" }, { now: NOW });
  assert.equal(rows.get("k").series, "sA");
  rows.clear();
  await svc.saveProgress(store, { ...base, contentType: "movie", contentId: "m1" }, { now: NOW });
  assert.equal("series" in rows.get("k"), false);
});

test("hideSeries hides every episode row of that series for that profile only", async () => {
  const m = models([
    row({ contentId: "a11" }), row({ contentId: "a12" }),
    row({ contentId: "b11", series: "sB" }),
    row({ contentId: "a11", profile: "p2" }),
    { profile: "p1", contentType: "movie", contentId: "m1", hidden: false },
  ]);
  await svc.hideSeries(m, "p1", "sA");
  const hidden = m.PlaybackProgress.docs.filter((d) => d.hidden).map((d) => `${d.profile}:${d.contentId}`);
  assert.deepEqual(hidden.sort(), ["p1:a11", "p1:a12"]);
});

test("purgeForEpisodes deletes progress and view events of those episodes for every profile", async () => {
  const m = models([row({ contentId: "a11" }), row({ contentId: "a11", profile: "p2" }), row({ contentId: "a12" }), { profile: "p1", contentType: "movie", contentId: "a11" }]);
  m.ViewEvent.docs.push({ contentType: "episode", contentId: "a11" }, { contentType: "episode", contentId: "a12" }, { contentType: "movie", contentId: "a11" });
  const out = await svc.purgeForEpisodes(m, ["a11"]);
  assert.deepEqual(out, { progress: 2, views: 1 });
  assert.equal(m.PlaybackProgress.docs.length, 2); // a12 episode row + the movie row with the same id string
  assert.deepEqual(await svc.purgeForEpisodes(m, []), { progress: 0, views: 0 });
});

test("getSeriesWatchSignals: one entry per series; completed only when the LAST episode is completed", async () => {
  const m = models([
    row({ contentId: "a11", percent: 40 }),
    row({ contentId: "a12", percent: 95, completed: true }),
    row({ contentId: "b11", series: "sB", percent: 100, completed: true }), // single-episode series, finished
  ]);
  const s = await svc.getSeriesWatchSignals(m, "p1");
  assert.deepEqual(s.inProgress, [{ contentId: "sA", percent: 95 }]);
  assert.deepEqual(s.completed, ["sB"]);
  assert.equal(s.rows.length, 2);
  assert.ok(s.rows.every((r) => r.contentType === "series"));
});
