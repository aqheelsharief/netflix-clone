import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
process.env.JWT_SECRET = "j".repeat(40);

const { fakeModel, NOW } = await import("./fakeDb.js");
const { VIDEO_DIR, UPLOAD_ROOT } = await import("../config/paths.js");
const { safeUnlink, resolveUploadPath } = await import("../utils/safeUnlink.js");
const cleanup = await import("../services/seriesCleanupService.js");
const catalog = await import("../services/adminCatalogService.js");
const { createSeriesController } = await import("../controllers/series.controller.js");
const { createSeasonController } = await import("../controllers/season.controller.js");
const { createEpisodeController } = await import("../controllers/episode.controller.js");
const { toAdminEpisode, toEpisodeCard, toSeriesCard } = await import("../utils/serializers/index.js");

fs.mkdirSync(VIDEO_DIR, { recursive: true });
const created = [];
after(() => { for (const f of created) fs.rmSync(f, { force: true }); }); // belt and braces: no test may leave a file behind
const makeFile = () => {
  const name = `video-${crypto.randomUUID()}.mp4`;
  fs.writeFileSync(path.join(VIDEO_DIR, name), "x");
  created.push(path.join(VIDEO_DIR, name));
  return { name, url: `/uploads/videos/${name}`, abs: path.join(VIDEO_DIR, name) };
};
const silent = { error() {}, warn() {}, log() {} };
const quiet = async (fn) => { const e = console.error, w = console.warn, l = console.log; console.error = console.warn = console.log = () => {}; try { return await fn(); } finally { console.error = e; console.warn = w; console.log = l; } };

// A fake "document": plain object with set/save like a Mongoose doc.
const docOf = (data) => Object.assign(data, { set(f) { Object.assign(this, f); }, async save() { this.saved = (this.saved ?? 0) + 1; } });
const rec = () => { const out = { code: 200 }; return Object.assign(out, { status(c) { out.code = c; return out; }, json(b) { out.body = b; return out; } }); };

const world = () => {
  const f1 = makeFile(), f2 = makeFile(), f3 = makeFile();
  const models = {
    Series: fakeModel([{ _id: "s1", title: "Show", releaseYear: 2020, isPublished: false, maturityRating: "13+" }]),
    Season: fakeModel([{ _id: "se1", series: "s1", seasonNumber: 1, isPublished: false }, { _id: "se2", series: "s1", seasonNumber: 2, isPublished: false }]),
    Episode: fakeModel([
      { _id: "e1", series: "s1", season: "se1", seasonNumber: 1, episodeNumber: 1, isPublished: true, durationSec: 100, videoUrl: f1.url },
      { _id: "e2", series: "s1", season: "se1", seasonNumber: 1, episodeNumber: 2, isPublished: false, durationSec: 100, videoUrl: f2.url },
      { _id: "e3", series: "s1", season: "se2", seasonNumber: 2, episodeNumber: 1, isPublished: false, durationSec: 100, videoUrl: f3.url },
    ]),
    PlaybackProgress: fakeModel([
      { _id: "p1", profile: "pr1", contentType: "episode", contentId: "e1", series: "s1" },
      { _id: "p2", profile: "pr2", contentType: "episode", contentId: "e3", series: "s1" },
      { _id: "p3", profile: "pr1", contentType: "movie", contentId: "m1" },
    ]),
    ViewEvent: fakeModel([{ _id: "v1", contentType: "episode", contentId: "e1" }, { _id: "v2", contentType: "movie", contentId: "m1" }]),
    Watchlist: fakeModel([{ _id: "w1", profile: "pr1", series: "s1" }, { _id: "w2", profile: "pr1", movie: "m1" }]),
    Feedback: fakeModel([{ _id: "fb1", contentType: "series", contentId: "s1" }, { _id: "fb2", contentType: "movie", contentId: "m1" }]),
  };
  return { models, files: [f1, f2, f3] };
};
const exists = (f) => fs.existsSync(f.abs);

// ---------------- safeUnlink / resolveUploadPath ----------------
test("resolveUploadPath accepts only a plain uploaded file name", () => {
  assert.ok(resolveUploadPath("/uploads/videos/video-abc.mp4").startsWith(VIDEO_DIR + path.sep));
  for (const bad of ["", null, undefined, 5, "https://evil.com/a.mp4", "/uploads/videos/../../etc/passwd", "/uploads/videos/..\\x.mp4", "/uploads/videos/a/b.mp4", "/uploads/videos/", "/etc/passwd", "uploads/videos/a.mp4", "/uploads/videos/a\0.mp4"]) {
    assert.equal(resolveUploadPath(bad), null, String(bad));
  }
});

test("safeUnlink: removes, tolerates missing, refuses outside uploads (incl. look-alike dirs)", async () => {
  const f = makeFile();
  assert.equal(await safeUnlink(f.abs), true);
  assert.equal(exists(f), false);
  assert.equal(await safeUnlink(f.abs), true, "already gone is success");
  // a real file outside uploads/ (portable: no /etc paths, this also runs on Windows)
  const outside = path.join(os.tmpdir(), `outside-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(outside, "keep me");
  assert.equal(await safeUnlink(outside, { log: silent }), false);
  assert.ok(fs.existsSync(outside), "a file outside uploads/ must survive");
  fs.rmSync(outside, { force: true });
  assert.equal(await safeUnlink(UPLOAD_ROOT + "-evil/x.mp4", { log: silent }), false);
  assert.equal(await safeUnlink("relative/path.mp4", { log: silent }), false);
  assert.equal(await safeUnlink(UPLOAD_ROOT, { log: silent }), false, "the root itself");
});

test("safeUnlink: retries once on EBUSY then gives up without throwing", async () => {
  let calls = 0;
  const unlink = async () => { calls += 1; const e = new Error("busy"); e.code = "EBUSY"; throw e; };
  assert.equal(await safeUnlink(path.join(VIDEO_DIR, "x.mp4"), { unlink, retryDelayMs: 1, log: silent }), false);
  assert.equal(calls, 2);
  let n = 0;
  const flaky = async () => { n += 1; if (n === 1) { const e = new Error("perm"); e.code = "EPERM"; throw e; } };
  assert.equal(await safeUnlink(path.join(VIDEO_DIR, "x.mp4"), { unlink: flaky, retryDelayMs: 1, log: silent }), true);
});

// ---------------- cascade deletes ----------------
test("deleteEpisode: row, progress, views and file go; other data stays", async () => {
  const { models, files } = world();
  const result = await cleanup.deleteEpisode({ _id: "e1", videoUrl: files[0].url }, { models });
  assert.deepEqual(result.deleted, { files: 1, filesFailed: 0 });
  assert.equal(exists(files[0]), false);
  assert.equal(models.Episode.docs.length, 2);
  assert.deepEqual(models.PlaybackProgress.docs.map((d) => d._id), ["p2", "p3"]);
  assert.deepEqual(models.ViewEvent.docs.map((d) => d._id), ["v2"]);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("deleteEpisode: a missing file does not throw", async () => {
  const { models, files } = world();
  fs.rmSync(files[0].abs);
  const result = await cleanup.deleteEpisode({ _id: "e1", videoUrl: files[0].url }, { models });
  assert.equal(result.deleted.filesFailed, 0);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("deleteSeason: 409 HAS_CHILDREN with counts and nothing touched; cascade removes episodes, progress, files; others untouched", async () => {
  const { models, files } = world();
  await assert.rejects(cleanup.deleteSeason({ _id: "se1" }, { models }), (e) => e.status === 409 && e.code === "HAS_CHILDREN" && e.extra.episodes === 2);
  assert.equal(models.Episode.docs.length, 3);
  assert.ok(exists(files[0]));
  const result = await cleanup.deleteSeason({ _id: "se1" }, { cascade: true, models });
  assert.equal(result.deleted.episodes, 2);
  assert.equal(result.deleted.files, 2);
  assert.equal(exists(files[0]) || exists(files[1]), false);
  assert.ok(exists(files[2]), "other season's file stays");
  assert.deepEqual(models.Season.docs.map((d) => d._id), ["se2"], "no renumbering, other season stays");
  assert.deepEqual(models.PlaybackProgress.docs.map((d) => d._id), ["p2", "p3"]);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("deleteSeason: an empty season deletes without cascade", async () => {
  const { models, files } = world();
  models.Season.docs.push({ _id: "se9", series: "s1", seasonNumber: 9 });
  const result = await cleanup.deleteSeason({ _id: "se9" }, { models });
  assert.equal(result.deleted.episodes, 0);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("deleteSeries: 409 without cascade; cascade removes everything incl. watchlist and series-level progress, keeps other views", async () => {
  const { models, files } = world();
  await assert.rejects(cleanup.deleteSeries({ _id: "s1" }, { models }), (e) => e.status === 409 && e.extra.seasons === 2 && e.extra.episodes === 3);
  const result = await cleanup.deleteSeries({ _id: "s1" }, { cascade: true, models });
  assert.deepEqual(result.deleted, { seasons: 2, episodes: 3, files: 3, filesFailed: 0 });
  assert.equal(files.some(exists), false);
  assert.equal(models.Series.docs.length + models.Season.docs.length + models.Episode.docs.length, 0);
  assert.deepEqual(models.PlaybackProgress.docs.map((d) => d._id), ["p3"], "movie progress stays");
  assert.deepEqual(models.Watchlist.docs.map((d) => d._id), ["w2"], "movie watchlist stays");
  assert.deepEqual(models.Feedback.docs.map((d) => d._id), ["fb2"], "movie feedback stays");
  assert.deepEqual(models.ViewEvent.docs.map((d) => d._id), ["v2"]);
});

test("deleteSeries: no seasons deletes immediately; a failing file is counted, not thrown", async () => {
  const { models, files } = world();
  models.Season.docs.length = 0; models.Episode.docs.length = 0;
  const r = await cleanup.deleteSeries({ _id: "s1" }, { models });
  assert.equal(r.deleted.seasons, 0);
  const w = world();
  const busy = async () => { const e = new Error("b"); e.code = "EBUSY"; throw e; };
  const r2 = await quiet(() => cleanup.deleteSeries({ _id: "s1" }, { cascade: true, models: w.models, unlinkOptions: { unlink: busy, retryDelayMs: 1, log: silent } }));
  assert.equal(r2.deleted.filesFailed, 3);
  assert.equal(w.models.Series.docs.length, 0, "rows are gone even though files could not be removed");
  [...files, ...w.files].forEach((f) => fs.rmSync(f.abs, { force: true }));
});

// ---------------- publish rules ----------------
test("publish rules name what is missing; idempotency", async () => {
  const { models, files } = world();
  assert.throws(() => catalog.assertCanPublishEpisode({ videoUrl: "", durationSec: 0 }), (e) => e.code === "PUBLISH_BLOCKED" && /video/.test(e.message) && /duration/.test(e.message));
  assert.doesNotThrow(() => catalog.assertCanPublishEpisode({ videoUrl: "/uploads/videos/x", durationSec: 5 }));
  await assert.rejects(catalog.assertCanPublishSeason({ _id: "se2" }, models), (e) => e.code === "PUBLISH_BLOCKED");
  await catalog.assertCanPublishSeason({ _id: "se1" }, models); // e1 is published
  await assert.rejects(catalog.assertCanPublishSeries({ _id: "s1" }, models), /published season/); // no published season yet
  models.Season.docs[0].isPublished = true;
  await catalog.assertCanPublishSeries({ _id: "s1" }, models);
  models.Episode.docs[0].isPublished = false;
  await assert.rejects(catalog.assertCanPublishSeries({ _id: "s1" }, models), /no published episode/);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("counts are computed from the rows (create/publish/delete cannot drift)", async () => {
  const { models, files } = world();
  const c = (await catalog.seriesCounts(models, ["s1"])).get("s1");
  assert.deepEqual(c, { seasonCount: 2, episodeCount: 3, publishedEpisodeCount: 1 });
  await cleanup.deleteEpisode(models.Episode.docs[0], { models });
  assert.deepEqual((await catalog.seriesCounts(models, ["s1"])).get("s1"), { seasonCount: 2, episodeCount: 2, publishedEpisodeCount: 0 });
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

// ---------------- controllers ----------------
const adminReq = (extra) => ({ user: { _id: "admin1" }, body: {}, query: {}, params: {}, ...extra });

test("createSeries: allow-list, forced draft, createdBy from the token; duplicate is 409", async () => {
  const { models } = world();
  const c = createSeriesController({ models });
  const res = rec();
  const body = { title: "New", description: "d", poster: "https://a/p", backdrop: "https://a/b", releaseYear: 2021, maturityRating: "16+", isPublished: true, views: 999, createdBy: "evil", _id: "forced" };
  await quiet(() => c.createSeries(adminReq({ body }), res));
  assert.equal(res.code, 201);
  const row = models.Series.docs.at(-1);
  assert.equal(row.isPublished, false);
  assert.equal(row.views, 0);
  assert.equal(row.createdBy, "admin1");
  assert.notEqual(row._id, "forced");
  assert.equal(res.body.series.isPublished, false);
  assert.equal("createdBy" in res.body.series, false);
  await assert.rejects(c.createSeries(adminReq({ body: { ...body, title: "Show", releaseYear: 2020 } }), rec()), (e) => e.status === 409 && e.code === "CONFLICT");
});

test("updateSeries / publish: isPublished only via publish; rules enforced; first publish stamps publishedAt once", async () => {
  const { models, files } = world();
  const c = createSeriesController({ models, now: () => NOW });
  const series = docOf({ _id: "s1", title: "Show", releaseYear: 2020, isPublished: false, publishedAt: null });
  await quiet(() => c.updateSeries(adminReq({ series, body: { title: "Show", isPublished: true, views: 5 } }), rec()));
  assert.equal(series.isPublished, false, "isPublished in a PATCH is ignored");
  assert.equal(series.views, undefined);
  await assert.rejects(c.setSeriesPublished(adminReq({ series, body: { isPublished: true } }), rec()), (e) => e.code === "PUBLISH_BLOCKED");
  models.Season.docs[0].isPublished = true;
  const res = rec();
  await quiet(() => c.setSeriesPublished(adminReq({ series, body: { isPublished: true } }), res));
  assert.equal(series.isPublished, true);
  assert.equal(series.publishedAt, NOW);
  const saved = series.saved;
  await quiet(() => c.setSeriesPublished(adminReq({ series, body: { isPublished: true } }), rec()));
  assert.equal(series.saved, saved, "publishing twice does not write again");
  await quiet(() => c.setSeriesPublished(adminReq({ series, body: { isPublished: false } }), rec()));
  await quiet(() => c.setSeriesPublished(adminReq({ series, body: { isPublished: true } }), rec()));
  assert.equal(series.publishedAt, NOW, "publishedAt is kept");
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("updateSeries: renaming into an existing title+year is 409", async () => {
  const { models, files } = world();
  models.Series.docs.push({ _id: "s2", title: "Other", releaseYear: 2020 });
  const c = createSeriesController({ models });
  const series = docOf({ _id: "s2", title: "Other", releaseYear: 2020 });
  await assert.rejects(c.updateSeries(adminReq({ series, body: { title: "Show" } }), rec()), (e) => e.status === 409);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("season controller: create (409 on duplicate number), update allow-list, unpublish warning, delete 409", async () => {
  const { models, files } = world();
  const c = createSeasonController({ models });
  const series = docOf({ _id: "s1", isPublished: true });
  const res = rec();
  await quiet(() => c.createSeason(adminReq({ series, body: { seasonNumber: 5, title: "Five", isPublished: true, series: "evil" } }), res));
  assert.equal(res.code, 201);
  assert.equal(models.Season.docs.at(-1).isPublished, false);
  assert.equal(models.Season.docs.at(-1).series, "s1");
  await assert.rejects(c.createSeason(adminReq({ series, body: { seasonNumber: 1 } }), rec()), (e) => e.status === 409 && /Season 1 already exists/.test(e.message));
  const season = docOf({ _id: "se1", series: "s1", seasonNumber: 1, isPublished: true });
  models.Season.docs[0].isPublished = true;
  models.Season.docs.pop(); // drop the new season so se1 is the only published one
  const r2 = rec();
  await quiet(() => c.setSeasonPublished(adminReq({ series, season, body: { isPublished: false } }), r2));
  assert.deepEqual(r2.body.warnings, ["series has no published season"]);
  assert.equal(series.isPublished, true, "the series is never auto-unpublished");
  await assert.rejects(c.deleteSeason(adminReq({ season, series }), rec()), (e) => e.code === "HAS_CHILDREN");
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("episode create: needs a file; duplicate number is 409 and the controller leaves the file for the middleware; success keeps it", async () => {
  const { models, files } = world();
  const c = createEpisodeController({ models });
  const season = docOf({ _id: "se1", seasonNumber: 1 });
  const series = docOf({ _id: "s1" });
  const base = { title: "T", durationSec: 60, thumbnail: "https://a/t.jpg" };
  await assert.rejects(c.createEpisode(adminReq({ season, series, body: { ...base, episodeNumber: 7 } }), rec()), (e) => e.status === 400);
  const upload = makeFile();
  await assert.rejects(c.createEpisode(adminReq({ season, series, file: { filename: upload.name, path: upload.abs }, body: { ...base, episodeNumber: 1 } }), rec()), (e) => e.status === 409 && /Episode 1 already exists in season 1/.test(e.message));
  assert.ok(exists(upload), "cleanup is the middleware's job on the failure path");
  const res = rec();
  await quiet(() => c.createEpisode(adminReq({ season, series, file: { filename: upload.name, path: upload.abs }, body: { ...base, episodeNumber: 7, videoUrl: "/evil", series: "evil", season: "evil", views: 9, isPublished: true } }), res));
  assert.equal(res.code, 201);
  const row = models.Episode.docs.at(-1);
  assert.deepEqual([row.series, row.season, row.seasonNumber, row.videoUrl, row.isPublished, row.views], ["s1", "se1", 1, upload.url, false, 0]);
  assert.equal(JSON.stringify(res.body).includes("uploads"), false, "no video path in the response");
  assert.equal(res.body.episode.hasVideo, true);
  assert.ok(exists(upload));
  [...files, upload].forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("episode update: replace video saves first, then removes the old file; failure keeps the old file", async () => {
  const { models, files } = world();
  const c = createEpisodeController({ models });
  const fresh = makeFile();
  const ep = docOf({ ...models.Episode.docs[0] });
  await quiet(() => c.updateEpisode(adminReq({ episode: ep, file: { filename: fresh.name }, body: { title: "New title" } }), rec()));
  assert.equal(ep.videoUrl, fresh.url);
  assert.equal(exists(files[0]), false, "old file removed after the save");
  assert.ok(exists(fresh));
  const fresh2 = makeFile();
  const bad = docOf({ ...models.Episode.docs[1] });
  bad.save = async () => { throw new Error("db down"); };
  await assert.rejects(c.updateEpisode(adminReq({ episode: bad, file: { filename: fresh2.name }, body: {} }), rec()), /db down/);
  assert.ok(exists(files[1]), "old file untouched when the save fails");
  await assert.rejects(c.updateEpisode(adminReq({ episode: ep, body: {} }), rec()), (e) => e.status === 400);
  [...files, fresh, fresh2].forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("episode update: renumbering into a taken number is 409; the same number is fine", async () => {
  const { models, files } = world();
  const c = createEpisodeController({ models });
  const ep = docOf({ ...models.Episode.docs[1] }); // E2 of season 1
  await assert.rejects(c.updateEpisode(adminReq({ episode: ep, body: { episodeNumber: 1 } }), rec()), (e) => e.status === 409);
  await quiet(() => c.updateEpisode(adminReq({ episode: ep, body: { episodeNumber: 2 } }), rec()));
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("episode publish: blocked without duration, idempotent, unpublish keeps file and progress", async () => {
  const { models, files } = world();
  const c = createEpisodeController({ models });
  const ep = docOf({ _id: "e2", videoUrl: files[1].url, durationSec: 0, isPublished: false });
  await assert.rejects(c.setEpisodePublished(adminReq({ episode: ep, body: { isPublished: true } }), rec()), (e) => e.code === "PUBLISH_BLOCKED");
  ep.durationSec = 100;
  await quiet(() => c.setEpisodePublished(adminReq({ episode: ep, body: { isPublished: true } }), rec()));
  await quiet(() => c.setEpisodePublished(adminReq({ episode: ep, body: { isPublished: true } }), rec()));
  assert.equal(ep.saved, 1);
  await quiet(() => c.setEpisodePublished(adminReq({ episode: ep, body: { isPublished: false } }), rec()));
  assert.ok(exists(files[1]));
  assert.equal(models.PlaybackProgress.docs.length, 3);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

// ---------------- viewer controllers ----------------
const viewer = (profile, extra = {}) => ({ profile, query: {}, params: {}, ...extra });
const viewerWorld = () => {
  const w = world();
  w.models.Series.docs[0].isPublished = true;
  w.models.Series.docs.push(
    { _id: "s2", title: "Teen Show", isPublished: true, maturityRating: "16+", genres: ["Drama"], views: 5, publishedAt: NOW, poster: "p", backdrop: "b" },
    { _id: "s3", title: "Kid Show", isPublished: true, maturityRating: "7+", genres: ["Drama", "Comedy"], views: 1, publishedAt: NOW, poster: "p", backdrop: "b" },
    { _id: "s4", title: "No Episodes", isPublished: true, maturityRating: "7+", genres: ["Drama"], poster: "p", backdrop: "b" },
  );
  w.models.Series.docs[0].genres = ["Drama", "Comedy"]; w.models.Series.docs[0].publishedAt = NOW; w.models.Series.docs[0].views = 3;
  w.models.Season.docs.push({ _id: "se20", series: "s2", seasonNumber: 1, isPublished: true }, { _id: "se30", series: "s3", seasonNumber: 1, isPublished: true });
  w.models.Season.docs[0].isPublished = true;
  w.models.Episode.docs.push(
    { _id: "e20", series: "s2", season: "se20", seasonNumber: 1, episodeNumber: 1, isPublished: true, videoUrl: "/uploads/videos/video-q.mp4", title: "x", thumbnail: "t", durationSec: 60 },
    { _id: "e30", series: "s3", season: "se30", seasonNumber: 1, episodeNumber: 1, isPublished: true, videoUrl: "/uploads/videos/video-r.mp4", title: "y", thumbnail: "t", durationSec: 60 },
  );
  return w;
};
const KIDS = { _id: "pr1", isKids: true, maturityLevel: "7+" };
const ADULT = { _id: "pr1", isKids: false, maturityLevel: "All" };

test("listSeries: hides restricted, empty and unpublished; Kids never see 16+; empty result is 200", async () => {
  const { models, files } = viewerWorld();
  const c = createSeriesController({ models, now: () => NOW });
  const kids = rec();
  await c.listSeries(viewer(KIDS), kids);
  assert.deepEqual(kids.body.items.map((i) => i.title), ["Kid Show"]);
  const adult = rec();
  await c.listSeries(viewer(ADULT, { query: { sort: "title" } }), adult);
  assert.deepEqual(adult.body.items.map((i) => i.title), ["Kid Show", "Show", "Teen Show"], "'No Episodes' and drafts are hidden");
  assert.equal(adult.body.pagination.total, 3);
  const none = rec();
  await c.listSeries(viewer(ADULT, { query: { q: "zzz" } }), none);
  assert.equal(none.code, 200);
  assert.deepEqual(none.body.items, []);
  const byGenre = rec();
  await c.listSeries(viewer(ADULT, { query: { genre: "Comedy", sort: "popular" } }), byGenre);
  assert.deepEqual(byGenre.body.items.map((i) => i.id), ["s1", "s3"]);
  assert.equal(JSON.stringify(adult.body).includes("videoUrl"), false);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("getSimilarSeries: shared genres only, never itself, never restricted for Kids, never invisible", async () => {
  const { models, files } = viewerWorld();
  const c = createSeriesController({ models, now: () => NOW });
  const seed = { ...models.Series.docs[0] }; // Show: Drama, Comedy
  const adult = rec();
  await c.getSimilarSeries(viewer(ADULT, { series: seed }), adult);
  assert.deepEqual(adult.body.items.map((i) => i.id), ["s3", "s2"], "2 shared genres first, then 1");
  const kids = rec();
  await c.getSimilarSeries(viewer(KIDS, { series: seed }), kids);
  assert.deepEqual(kids.body.items.map((i) => i.id), ["s3"]);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("getSeries: playTarget is the first episode with no progress; resume only when started; watchlist flag per profile", async () => {
  const { models, files } = viewerWorld();
  const c = createSeriesController({ models, now: () => NOW });
  models.PlaybackProgress.docs.length = 0;
  const fresh = rec();
  await c.getSeries(viewer(ADULT, { series: models.Series.docs[0] }), fresh);
  assert.equal(fresh.body.series.resume, null);
  assert.equal(fresh.body.series.playTarget.episodeNumber, 1);
  assert.equal(fresh.body.series.inWatchlist, true);
  assert.deepEqual(fresh.body.series.seasons.map((s) => s.seasonNumber), [1]);
  models.PlaybackProgress.docs.push({ _id: "px", profile: "pr1", contentType: "episode", contentId: "e1", series: "s1", positionSec: 40, durationSec: 100, completed: false, lastPlayedAt: NOW });
  const resumed = rec();
  await c.getSeries(viewer(ADULT, { series: models.Series.docs[0] }), resumed);
  assert.equal(resumed.body.series.resume.positionSec, 40);
  assert.equal(resumed.body.series.playTarget.episodeId, "e1");
  const other = rec();
  await c.getSeries(viewer({ ...ADULT, _id: "pr9" }, { series: models.Series.docs[0] }), other);
  assert.equal(other.body.series.resume, null, "another profile has no progress");
  assert.equal(other.body.series.inWatchlist, false);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("season episodes: published only, progress attached from ONE map, no video path; episode detail has prev/next", async () => {
  const { models, files } = viewerWorld();
  const s = createSeasonController({ models, now: () => NOW });
  models.PlaybackProgress.docs.length = 0;
  models.PlaybackProgress.docs.push({ _id: "px", profile: "pr1", contentType: "episode", contentId: "e1", series: "s1", positionSec: 40, durationSec: 100, percent: 40, completed: false, lastPlayedAt: NOW });
  models.Episode.docs[1].isPublished = true; // e2 published
  const res = rec();
  await s.listSeasonEpisodes(viewer(ADULT, { season: models.Season.docs[0] }), res);
  assert.deepEqual(res.body.items.map((i) => i.id), ["e1", "e2"]);
  assert.deepEqual(res.body.items[0].progress, { positionSec: 40, percent: 40, completed: false });
  assert.equal(res.body.items[1].progress, null);
  assert.equal(JSON.stringify(res.body).includes("videoUrl"), false);
  const e = createEpisodeController({ models, now: () => NOW });
  const det = rec();
  await e.getEpisode(viewer(ADULT, { episode: models.Episode.docs[0], season: models.Season.docs[0], series: models.Series.docs[0] }), det);
  assert.equal(det.body.episode.next.id, "e2");
  assert.equal(det.body.episode.prev, null);
  assert.equal(det.body.episode.resumePositionSec, 40);
  assert.equal(JSON.stringify(det.body).includes("uploads"), false);
  files.forEach((f) => fs.rmSync(f.abs, { force: true }));
});

test("serializers never leak the video path or createdBy", () => {
  const ep = { _id: "e", series: "s", season: "x", videoUrl: "/uploads/videos/video-a.mp4", createdBy: "u", views: 3, title: "t" };
  assert.equal(JSON.stringify(toAdminEpisode(ep)).includes("uploads"), false);
  assert.equal(JSON.stringify(toEpisodeCard(ep)).includes("uploads"), false);
  assert.equal("createdBy" in toSeriesCard({ _id: "s", createdBy: "u", views: 9 }), false);
  assert.equal("views" in toSeriesCard({ _id: "s", views: 9 }), false);
});
