import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import fs from "fs";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);

const { createSeriesRouter } = await import("../routes/series.routes.js");
const { createSeasonRouter } = await import("../routes/season.routes.js");
const { createEpisodeRouter } = await import("../routes/episode.routes.js");
const { requireAdmin } = await import("../middleware/auth.middleware.js");
const { default: noStore } = await import("../middleware/noStore.js");
const { createSeriesLoaders } = await import("../middleware/seriesLoaders.middleware.js");
const { episodeUploadLimiter } = await import("../middleware/rateLimit.middleware.js");
const { errorHandler, notFound } = await import("../middleware/error.middleware.js");
const { default: HttpError } = await import("../utils/HttpError.js");
const { VIDEO_DIR } = await import("../config/paths.js");
const { fakeModel, NOW } = await import("./fakeDb.js");

// ---------- ids and a small catalog ----------
const hex = (n) => n.toString(16).padStart(24, "0");
const ID = { sOk: hex(1), sAdult: hex(2), sDraft: hex(3), sNoRating: hex(4), seOk: hex(11), seDraft: hex(12), seAdult: hex(13), seDraftSeries: hex(14), eOk: hex(21), eAdult: hex(22), eDraft: hex(23), eOrphan: hex(24), eWrongSeason: hex(25), ghost: hex(999) };
const catalog = () => ({
  Series: fakeModel([
    { _id: ID.sOk, title: "Ok", isPublished: true, maturityRating: "13+" },
    { _id: ID.sAdult, title: "Adult", isPublished: true, maturityRating: "16+" },
    { _id: ID.sDraft, title: "Draft", isPublished: false, maturityRating: "All" },
    { _id: ID.sNoRating, title: "NoRating", isPublished: true },
  ]),
  Season: fakeModel([
    { _id: ID.seOk, series: ID.sOk, seasonNumber: 1, isPublished: true, releaseDate: null },
    { _id: ID.seDraft, series: ID.sOk, seasonNumber: 2, isPublished: false, releaseDate: null },
    { _id: ID.seAdult, series: ID.sAdult, seasonNumber: 1, isPublished: true, releaseDate: null },
    { _id: ID.seDraftSeries, series: ID.sDraft, seasonNumber: 1, isPublished: true, releaseDate: null },
  ]),
  Episode: fakeModel([
    { _id: ID.eOk, series: ID.sOk, season: ID.seOk, seasonNumber: 1, episodeNumber: 1, isPublished: true, releaseDate: null },
    { _id: ID.eAdult, series: ID.sAdult, season: ID.seAdult, seasonNumber: 1, episodeNumber: 1, isPublished: true, releaseDate: null },
    { _id: ID.eDraft, series: ID.sOk, season: ID.seOk, seasonNumber: 1, episodeNumber: 2, isPublished: false, releaseDate: null },
    { _id: ID.eOrphan, series: ID.sOk, season: ID.ghost, seasonNumber: 9, episodeNumber: 1, isPublished: true, releaseDate: null },
    { _id: ID.eWrongSeason, series: ID.sOk, season: ID.seAdult, seasonNumber: 1, episodeNumber: 3, isPublished: true, releaseDate: null }, // season belongs to ANOTHER series
  ]),
});

// ---------- fakes for the database-bound guards ----------
// x-user: "admin:<id>" | "user:<id>"; nothing -> 401 like the real protect.
const fakeProtect = (req, res, next) => {
  const header = req.get("x-user");
  if (!header) throw new HttpError(401, "Not authorized, no token", "UNAUTHENTICATED");
  const [role, id] = header.split(":");
  req.user = { _id: id, role };
  next();
};
const PROFILES = { kids: { _id: "pk", isKids: true, maturityLevel: "7+" }, adult: { _id: "pa", isKids: false, maturityLevel: "All" }, teen: { _id: "pt", isKids: false, maturityLevel: "16+" } };
const fakeWithOwnedProfile = (req, res, next) => {
  const raw = req.query.profileId;
  if (typeof raw !== "string" || !raw) throw new HttpError(400, "Profile is required", "VALIDATION_ERROR");
  if (!PROFILES[raw]) throw new HttpError(404, "Profile not found", "NOT_FOUND");
  req.profile = PROFILES[raw];
  next();
};
const pass = (req, res, next) => next();
const guard = { protect: fakeProtect, requireAdmin, withOwnedProfile: fakeWithOwnedProfile, noStore };
const hits = [];
const controllers = new Proxy({}, { get: (_, name) => (req, res) => { hits.push(name); res.status(name.startsWith("create") ? 201 : 200).json({ success: true, hit: name, hasFile: Boolean(req.file), body: req.body }); } });

let server;
let base;
const models = catalog();
const loaders = createSeriesLoaders({ models, now: () => NOW });

before(async () => {
  const app = express();
  app.use(express.json());
  const limiters = { write: pass, upload: pass };
  app.use("/api/series", createSeriesRouter({ controllers, guard, middleware: loaders, limiter: pass }));
  app.use("/api/seasons", createSeasonRouter({ controllers, guard, middleware: loaders, limiters }));
  app.use("/api/episodes", createEpisodeRouter({ controllers, guard, middleware: loaders, limiters }));
  // a second app mount with the REAL upload limiter, used by the rate-limit test only
  app.use("/limited/seasons", createSeasonRouter({ controllers, guard, middleware: loaders, limiters: { write: pass, upload: episodeUploadLimiter } }));
  // a controller that fails after the upload (duplicate episode number)
  const failing = new Proxy({}, { get: (_, name) => () => { throw new HttpError(409, "Episode number already exists", "CONFLICT", { fields: { episodeNumber: "taken" } }); } });
  app.use("/dup/seasons", createSeasonRouter({ controllers: failing, guard, middleware: loaders, limiters }));
  app.use(notFound);
  app.use(errorHandler);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const call = async (method, path, { user, body, form } = {}) => {
  const headers = {};
  if (user) headers["x-user"] = user;
  let payload;
  if (form) payload = form;
  else if (body !== undefined && method !== "GET" && method !== "HEAD") { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(base + path, { method, headers, body: payload });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json, headers: res.headers };
};
const ADMIN = "admin:a1";
const USER = "user:u1";
const q = (profile) => `?profileId=${profile}`;
const videoFiles = () => new Set(fs.readdirSync(VIDEO_DIR).filter((f) => f.startsWith("video-")));
const mp4 = () => new Blob([Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(16)])], { type: "video/mp4" });
const episodeForm = (fields, withFile = true) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (withFile) form.append("video", mp4(), "clip.mp4");
  return form;
};
const GOOD_EPISODE = { episodeNumber: "1", title: "Pilot", durationSec: "1200", thumbnail: "https://a.com/t.jpg" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 150)); // the cleanup hook runs on response "finish"

// =====================================================================================
// 1. every admin route: 401 / 403 / guard passes
// =====================================================================================
const ADMIN_ROUTES = [
  ["A1", "GET", `/api/series/admin/list`],
  ["A2", "GET", `/api/series/admin/${ID.sOk}`],
  ["A3", "POST", `/api/series`],
  ["A4", "PATCH", `/api/series/${ID.sOk}`],
  ["A5", "PATCH", `/api/series/${ID.sOk}/publish`],
  ["A6", "DELETE", `/api/series/${ID.sOk}`],
  ["A7", "POST", `/api/series/${ID.sOk}/seasons`],
  ["A8", "GET", `/api/seasons/${ID.seOk}/episodes`],
  ["A9", "PATCH", `/api/seasons/${ID.seOk}`],
  ["A10", "PATCH", `/api/seasons/${ID.seOk}/publish`],
  ["A11", "DELETE", `/api/seasons/${ID.seOk}`],
  ["A12", "POST", `/api/seasons/${ID.seOk}/episodes`],
  ["A13", "PATCH", `/api/episodes/${ID.eOk}`],
  ["A14", "PATCH", `/api/episodes/${ID.eOk}/publish`],
  ["A15", "DELETE", `/api/episodes/${ID.eOk}`],
];

test("every admin route: no token 401, normal user 403, admin gets past the guard", async () => {
  for (const [name, method, path] of ADMIN_ROUTES) {
    const filesBefore = videoFiles();
    const anon = await call(method, path);
    assert.equal(anon.status, 401, `${name} anonymous`);
    const user = await call(method, path, { user: USER, body: {} });
    assert.equal(user.status, 403, `${name} normal user`);
    assert.equal(user.json.code, "FORBIDDEN", name);
    const admin = await call(method, path, { user: ADMIN, body: {} });
    assert.ok(![401, 403, 500].includes(admin.status), `${name} admin got ${admin.status}`);
    assert.deepEqual(videoFiles(), filesBefore, `${name} left a file`);
  }
});

test("admin routes with valid input reach the controller with the documented status", async () => {
  const series = { title: "New", description: "d", poster: "https://a.com/p.jpg", backdrop: "https://a.com/b.jpg", releaseYear: 2020, maturityRating: "13+" };
  assert.equal((await call("POST", "/api/series", { user: ADMIN, body: series })).status, 201);
  assert.equal((await call("PATCH", `/api/series/${ID.sOk}`, { user: ADMIN, body: { title: "x" } })).status, 200);
  assert.equal((await call("PATCH", `/api/series/${ID.sOk}/publish`, { user: ADMIN, body: { isPublished: true } })).status, 200);
  assert.equal((await call("POST", `/api/series/${ID.sOk}/seasons`, { user: ADMIN, body: { seasonNumber: 3 } })).status, 201);
  assert.equal((await call("PATCH", `/api/seasons/${ID.seOk}`, { user: ADMIN, body: { title: "S1" } })).status, 200);
  assert.equal((await call("DELETE", `/api/seasons/${ID.seOk}`, { user: ADMIN })).status, 200);
  const created = await call("POST", `/api/seasons/${ID.seOk}/episodes`, { user: ADMIN, form: episodeForm(GOOD_EPISODE, false) });
  assert.equal(created.status, 201);
  assert.equal(created.json.body.episodeNumber, 1); // validate() converted the multipart string
  assert.equal((await call("DELETE", `/api/episodes/${ID.eOk}`, { user: ADMIN })).status, 200);
});

test("the literal 'admin' path is never read as a series id", async () => {
  const res = await call("GET", "/api/series/admin/list", { user: ADMIN });
  assert.equal(res.status, 200);
  assert.equal(res.json.hit, "adminListSeries");
  const viewer = await call("GET", `/api/series/${ID.sOk}${q("adult")}`, { user: USER });
  assert.equal(viewer.json.hit, "getSeries");
});

// =====================================================================================
// 2. multipart chain order
// =====================================================================================
test("invalid body + real video: 400 with fields, and the uploaded file is deleted", async () => {
  const before = videoFiles();
  const res = await call("POST", `/api/seasons/${ID.seOk}/episodes`, { user: ADMIN, form: episodeForm({ episodeNumber: "1" }) }); // no title, duration, thumbnail
  assert.equal(res.status, 400);
  assert.equal(res.json.code, "VALIDATION_ERROR");
  assert.ok(res.json.fields.title && res.json.fields.durationSec && res.json.fields.thumbnail);
  await settle();
  assert.deepEqual(videoFiles(), before, "orphan file left on disk");
});

test("failure AFTER the upload (duplicate episode number, 409): the file is deleted", async () => {
  const before = videoFiles();
  const res = await call("POST", `/dup/seasons/${ID.seOk}/episodes`, { user: ADMIN, form: episodeForm(GOOD_EPISODE) });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, "CONFLICT");
  await settle();
  assert.deepEqual(videoFiles(), before);
});

test("a successful create keeps the file (the controller owns it from there)", async () => {
  const before = videoFiles();
  const res = await call("POST", `/api/seasons/${ID.seOk}/episodes`, { user: ADMIN, form: episodeForm(GOOD_EPISODE) });
  assert.equal(res.status, 201);
  assert.equal(res.json.hasFile, true);
  await settle();
  const added = [...videoFiles()].filter((f) => !before.has(f));
  assert.equal(added.length, 1);
  assert.match(added[0], /^video-[0-9a-f-]{36}\.mp4$/);
  for (const f of added) fs.unlinkSync(`${VIDEO_DIR}/${f}`);
});

test("nothing is written when identity, id or parent is wrong (checks run BEFORE multer)", async () => {
  const before = videoFiles();
  assert.equal((await call("POST", `/api/seasons/${ID.seOk}/episodes`, { form: episodeForm(GOOD_EPISODE) })).status, 401);
  assert.equal((await call("POST", `/api/seasons/${ID.seOk}/episodes`, { user: USER, form: episodeForm(GOOD_EPISODE) })).status, 403);
  assert.equal((await call("POST", `/api/seasons/not-an-id/episodes`, { user: ADMIN, form: episodeForm(GOOD_EPISODE) })).status, 400);
  assert.equal((await call("POST", `/api/seasons/${ID.ghost}/episodes`, { user: ADMIN, form: episodeForm(GOOD_EPISODE) })).status, 404);
  assert.equal((await call("PATCH", `/api/episodes/${ID.ghost}`, { user: ADMIN, form: episodeForm({ title: "x" }) })).status, 404);
  await settle();
  assert.deepEqual(videoFiles(), before);
});

test("a text file renamed .mp4 is refused with 400 and leaves no file", async () => {
  const before = videoFiles();
  const form = episodeForm(GOOD_EPISODE, false);
  form.append("video", new Blob(["this is not a video at all, just text"], { type: "video/mp4" }), "fake.mp4");
  const res = await call("POST", `/api/seasons/${ID.seOk}/episodes`, { user: ADMIN, form });
  assert.equal(res.status, 400);
  await settle();
  assert.deepEqual(videoFiles(), before);
});

test("episode PATCH: a refused field (season) is 400 and the new file is deleted", async () => {
  const before = videoFiles();
  const res = await call("PATCH", `/api/episodes/${ID.eOk}`, { user: ADMIN, form: episodeForm({ season: ID.seAdult }) });
  assert.equal(res.status, 400);
  assert.match(res.json.message, /cannot be moved/i);
  await settle();
  assert.deepEqual(videoFiles(), before);
});

test("upload limiter: the 21st upload from one admin in an hour is 429 RATE_LIMITED", async () => {
  const user = "admin:limit-test-user";
  for (let i = 1; i <= 20; i += 1) {
    const res = await call("POST", `/limited/seasons/${ID.seOk}/episodes`, { user, form: episodeForm(GOOD_EPISODE, false) });
    assert.equal(res.status, 201, `upload ${i}`);
  }
  const blocked = await call("POST", `/limited/seasons/${ID.seOk}/episodes`, { user, form: episodeForm(GOOD_EPISODE) });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.json.code, "RATE_LIMITED");
  await settle();
  // another admin is not affected
  assert.equal((await call("POST", `/limited/seasons/${ID.seOk}/episodes`, { user: "admin:someone-else", form: episodeForm(GOOD_EPISODE, false) })).status, 201);
});

// =====================================================================================
// 3. ids and numbers: 400, never 500
// =====================================================================================
test("garbage ids and season numbers answer 400 VALIDATION_ERROR, not 500", async () => {
  for (const path of ["/api/series/not-an-id", "/api/series/123", `/api/series/${ID.sOk}x/seasons`, "/api/episodes/zzz", `/api/series/${"g".repeat(24)}`]) {
    const res = await call("GET", `${path}${q("adult")}`, { user: USER });
    assert.equal(res.status, 400, path);
    assert.equal(res.json.code, "VALIDATION_ERROR", path);
  }
  for (const bad of ["0", "abc", "100", "1.5", "-1", "1e1"]) {
    const res = await call("GET", `/api/series/${ID.sOk}/seasons/${bad}/episodes${q("adult")}`, { user: USER });
    assert.equal(res.status, 400, `seasonNumber=${bad}`);
    assert.equal(res.json.code, "VALIDATION_ERROR");
  }
  assert.equal((await call("PATCH", "/api/seasons/xyz", { user: ADMIN, body: {} })).status, 400);
});

// =====================================================================================
// 4. loaders: visibility
// =====================================================================================
test("unpublished / hidden / orphan content: 404 for viewers, found on admin routes", async () => {
  const viewer = (path) => call("GET", `${path}${q("adult")}`, { user: USER });
  assert.equal((await viewer(`/api/series/${ID.sDraft}`)).status, 404);
  assert.equal((await viewer(`/api/series/${ID.sDraft}/seasons`)).status, 404);
  assert.equal((await viewer(`/api/series/${ID.sOk}/seasons/2/episodes`)).status, 404); // draft season
  assert.equal((await viewer(`/api/series/${ID.sOk}/seasons/7/episodes`)).status, 404); // no such season
  assert.equal((await viewer(`/api/episodes/${ID.eDraft}`)).status, 404);
  assert.equal((await viewer(`/api/episodes/${ID.eOrphan}`)).status, 404); // season missing
  assert.equal((await viewer(`/api/episodes/${ID.eWrongSeason}`)).status, 404); // season of another series
  assert.equal((await viewer(`/api/episodes/${ID.ghost}`)).status, 404);
  // admin routes load drafts
  assert.equal((await call("GET", `/api/series/admin/${ID.sDraft}`, { user: ADMIN })).status, 200);
  assert.equal((await call("GET", `/api/seasons/${ID.seDraft}/episodes`, { user: ADMIN })).status, 200);
  // an admin orphan is a 404, never a crash
  assert.equal((await call("PATCH", `/api/episodes/${ID.eOrphan}/publish`, { user: ADMIN, body: { isPublished: true } })).status, 404);
  assert.equal((await call("GET", `/api/series/admin/${ID.ghost}`, { user: ADMIN })).status, 404);
});

test("visible content reaches the controller", async () => {
  for (const [path, hit] of [
    [`/api/series/${ID.sOk}`, "getSeries"], [`/api/series/${ID.sOk}/similar`, "getSimilarSeries"], [`/api/series/${ID.sOk}/seasons`, "listSeasons"],
    [`/api/series/${ID.sOk}/seasons/1/episodes`, "listSeasonEpisodes"], [`/api/episodes/${ID.eOk}`, "getEpisode"], [`/api/series`, "listSeries"],
  ]) {
    const res = await call("GET", `${path}${q("adult")}`, { user: USER });
    assert.equal(res.status, 200, path);
    assert.equal(res.json.hit, hit);
  }
});

// =====================================================================================
// 5. profile ownership and 6. maturity
// =====================================================================================
test("viewer routes: no token 401, missing profileId 400, unknown profile 404", async () => {
  for (const path of [`/api/series`, `/api/series/${ID.sOk}`, `/api/series/${ID.sOk}/seasons`, `/api/series/${ID.sOk}/seasons/1/episodes`, `/api/episodes/${ID.eOk}`]) {
    assert.equal((await call("GET", path)).status, 401, `${path} anonymous`);
    const missing = await call("GET", path, { user: USER });
    assert.equal(missing.status, 400, `${path} no profileId`);
    assert.equal(missing.json.code, "VALIDATION_ERROR");
    assert.equal((await call("GET", `${path}${q("someone-elses")}`, { user: USER })).status, 404, `${path} foreign profile`);
  }
});

test("Kids profile on a 16+ series: 403 CONTENT_RESTRICTED on detail, seasons, season episodes and the episode route", async () => {
  for (const path of [`/api/series/${ID.sAdult}`, `/api/series/${ID.sAdult}/seasons`, `/api/series/${ID.sAdult}/similar`, `/api/series/${ID.sAdult}/seasons/1/episodes`, `/api/episodes/${ID.eAdult}`]) {
    const res = await call("GET", `${path}${q("kids")}`, { user: USER });
    assert.equal(res.status, 403, path);
    assert.equal(res.json.code, "CONTENT_RESTRICTED");
    assert.equal("maturityRating" in res.json, false, "the body must not leak the rating");
    assert.equal((await call("GET", `${path}${q("adult")}`, { user: USER })).status, 200, `${path} adult`);
  }
  // a 13+ series is also too much for Kids; a 16+ profile may see 16+
  assert.equal((await call("GET", `/api/series/${ID.sOk}${q("kids")}`, { user: USER })).status, 403);
  assert.equal((await call("GET", `/api/series/${ID.sAdult}${q("teen")}`, { user: USER })).status, 200);
});

test("hidden beats restricted: an unpublished series is 404 even for Kids (no existence leak)", async () => {
  assert.equal((await call("GET", `/api/series/${ID.sDraft}${q("kids")}`, { user: USER })).status, 404);
});

test("unknown or missing rating counts as 18+; a profile with level All is unrestricted", async () => {
  assert.equal((await call("GET", `/api/series/${ID.sNoRating}${q("teen")}`, { user: USER })).status, 403);
  assert.equal((await call("GET", `/api/series/${ID.sNoRating}${q("kids")}`, { user: USER })).status, 403);
  assert.equal((await call("GET", `/api/series/${ID.sNoRating}${q("adult")}`, { user: USER })).status, 200);
});

// =====================================================================================
// 10. cache header and structure
// =====================================================================================
test("every route sends Cache-Control: private, no-store", async () => {
  for (const path of [`/api/series${q("adult")}`, `/api/series/${ID.sOk}${q("adult")}`, `/api/episodes/${ID.eOk}${q("adult")}`]) {
    const res = await call("GET", path, { user: USER });
    assert.equal(res.headers.get("cache-control"), "private, no-store", path);
  }
  assert.equal((await call("GET", "/api/series/admin/list", { user: ADMIN })).headers.get("cache-control"), "private, no-store");
});

test("route tables: each route exists once, admin routes carry requireAdmin, 'admin' paths precede '/:seriesId'", () => {
  const routers = {
    series: createSeriesRouter({ controllers, guard, middleware: loaders, limiter: pass }),
    season: createSeasonRouter({ controllers, guard, middleware: loaders, limiters: { write: pass, upload: pass } }),
    episode: createEpisodeRouter({ controllers, guard, middleware: loaders, limiters: { write: pass, upload: pass } }),
  };
  const table = (router) => router.stack.filter((l) => l.route).map((l) => ({ key: `${Object.keys(l.route.methods)[0].toUpperCase()} ${l.route.path}`, handlers: l.route.stack.map((s) => s.handle) }));
  const series = table(routers.series);
  assert.deepEqual(series.map((r) => r.key), [
    "GET /", "GET /admin/list", "GET /admin/:seriesId", "POST /", "GET /:seriesId", "GET /:seriesId/similar", "GET /:seriesId/seasons",
    "GET /:seriesId/seasons/:seasonNumber/episodes", "PATCH /:seriesId", "PATCH /:seriesId/publish", "DELETE /:seriesId", "POST /:seriesId/seasons",
  ]);
  assert.deepEqual(table(routers.season).map((r) => r.key), ["GET /:seasonId/episodes", "PATCH /:seasonId", "PATCH /:seasonId/publish", "DELETE /:seasonId", "POST /:seasonId/episodes"]);
  assert.deepEqual(table(routers.episode).map((r) => r.key), ["GET /:episodeId", "PATCH /:episodeId", "PATCH /:episodeId/publish", "DELETE /:episodeId"]);
  const viewerKeys = new Set(["GET /", "GET /:seriesId", "GET /:seriesId/similar", "GET /:seriesId/seasons", "GET /:seriesId/seasons/:seasonNumber/episodes", "GET /:episodeId"]);
  for (const [name, router] of Object.entries(routers)) {
    assert.deepEqual(router.stack.slice(0, 2).map((l) => l.handle), [fakeProtect, noStore], `${name}: protect then noStore first`);
    for (const route of table(router)) {
      const viewer = viewerKeys.has(route.key) && !(name === "season");
      assert.equal(route.handlers.includes(requireAdmin), !viewer, `${name} ${route.key}`);
      assert.equal(route.handlers.includes(fakeWithOwnedProfile), viewer, `${name} ${route.key} profile check`);
    }
  }
  // multipart routes: limiter -> multer -> verifyVideoUpload -> validate -> controller, in that order
  const a12 = table(routers.season).find((r) => r.key === "POST /:seasonId/episodes").handlers;
  const names = a12.map((h) => h.name);
  assert.ok(names.indexOf("verifyVideoUpload") > names.indexOf("multerMiddleware"), "multer before verify");
  assert.ok(a12.indexOf(loaders.loadAdminSeason) < names.indexOf("multerMiddleware"), "loader before multer");
  assert.equal(names.indexOf("verifyVideoUpload") + 2, a12.length - 1, "exactly one handler (validate) between verifyVideoUpload and the controller");
});
