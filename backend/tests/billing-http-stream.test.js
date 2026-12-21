import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);
process.env.STREAM_TOKEN_SECRET = "t".repeat(40);

const { buildBillingHarness } = await import("./helpers/billingFakes.js");
const { createStreamController } = await import("../controllers/stream.controller.js");
const { createStreamRouter } = await import("../routes/stream.routes.js");
const { createBillingRouter } = await import("../routes/billingRoutes.js");
const { createStreamsOverview } = await import("../services/billing/streamsOverview.js");
const { createBillingLimiters } = await import("../middleware/billingLimiters.js");
const { errorHandler, notFound } = await import("../middleware/error.middleware.js");
const { default: HttpError } = await import("../utils/HttpError.js");
const { signStreamToken } = await import("../utils/streamToken.js");
const { renditionFileFor, isSafeRenditionFilename } = await import("../services/qualityService.js");

const oid = (c) => c.repeat(24);
const MOVIE = oid("a");
const PROFILE = oid("b");
const body = (o = {}) => JSON.stringify({ profileId: PROFILE, contentType: "movie", contentId: MOVIE, ...o });

// A whole stack of fakes around the real controller, entitlement and lease services.
const setup = async ({ planCode = "basic", subscribed = true, sessionAlive = () => true } = {}) => {
  const h = await buildBillingHarness();
  h.renditions[MOVIE] = [{ quality: 480, filename: "m-480.mp4" }, { quality: 720, filename: "m-720.mp4" }, { quality: 1080, filename: "m-1080.mp4" }];
  if (subscribed) {
    const s = await h.startSubscription({ planCode });
    const r = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId });
    await h.deliver(r.webhook);
  }
  const served = [];
  const controller = createStreamController({
    requireProfile: async (id, userId) => {
      if (id !== PROFILE || userId !== "u1") throw new HttpError(404, "Profile not found", "NOT_FOUND");
      return { _id: PROFILE, name: "Asha" };
    },
    loadPlayable: async (type, id) => ({ contentType: type, contentId: id, maturityRating: "All", videoUrl: "/uploads/videos/legacy.mp4" }),
    canStream: h.entitlement.assertCanStream,
    admit: h.entitlement.admitStream,
    leases: h.streamLeases,
    loadRenditions: async (type, id) => h.renditions[id] ?? [],
    statFile: async (url) => ({ filePath: url, size: 1, mtimeMs: 0, contentType: "video/mp4" }),
    sendFile: async (req, res, file) => { served.push(file.filePath); res.status(200).set("Cache-Control", "private, no-store").end("video"); },
    sessionAlive,
    config: { STREAM_TOKEN_TTL_SEC: 1800, STREAM_CHECK_SESSION: true },
    now: h.clock.now,
  });
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => {
    const id = req.get("x-user");
    if (!id) return next(new HttpError(401, "Not authorized", "UNAUTHENTICATED"));
    req.user = { _id: id, role: req.get("x-role") || "user" };
    req.session = { sid: req.get("x-sid") || "s1" };
    next();
  };
  const L = createBillingLimiters();
  app.use("/api/stream", createStreamRouter({ auth, controller, limiters: { token: (q, s, n) => n(), heartbeat: L.leaseHeartbeat, release: L.leaseRelease } }));
  const overview = createStreamsOverview({
    listLeases: async (userId, at) => (await h.leaseStore.listUnexpired(userId, at)),
    findSessions: async () => [{ sid: "s1", deviceLabel: "Chrome on Windows" }, { sid: "s2", deviceLabel: "Safari on iPhone" }],
    findProfiles: async () => [{ _id: PROFILE, name: "Asha" }],
    findTitles: async (type, ids) => ids.map((id) => ({ _id: id, title: `Title ${type}` })),
    getEntitlement: h.entitlement.getEntitlementForUser,
    now: h.clock.now,
  });
  app.use("/api/billing", createBillingRouter({ auth, getStreams: overview, billing: {}, planService: { listActivePlans: async () => [] } }));
  app.use(notFound);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { user = "u1", sid = "s1", role, b } = {}) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}), "x-sid": sid, ...(role ? { "x-role": role } : {}) },
      body: b,
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 204 or media */ }
    return { r, status: r.status, json, text };
  };
  const mint = (o = {}, who = {}) => call("POST", "/api/stream/token", { b: body(o), ...who });
  const play = (url, init) => fetch(`${base}${url}`, init);
  return { h, call, mint, play, served, close: () => server.close() };
};

test("mint without a subscription -> 402 SUBSCRIPTION_REQUIRED and no lease is left", async () => {
  const t = await setup({ subscribed: false });
  try {
    const r = await t.mint();
    assert.equal(r.status, 402);
    assert.equal(r.json.code, "SUBSCRIPTION_REQUIRED");
    assert.equal(t.h.leaseStore.rows.size, 0);
  } finally { t.close(); }
});

test("mint on Basic: quality 480 granted, response carries quality/availableQualities/maxStreams, no-store", async () => {
  const t = await setup();
  try {
    const r = await t.mint();
    assert.equal(r.status, 200);
    assert.equal(r.json.quality, 480);
    assert.deepEqual(r.json.availableQualities, [480]);
    assert.equal(r.json.maxStreams, 1);
    assert.match(r.r.headers.get("cache-control"), /no-store/);
    assert.equal(t.h.leaseStore.rows.size, 1);
  } finally { t.close(); }
});

test("mint on Basic from a second session -> 409 STREAM_LIMIT_REACHED with maxStreams: 1", async () => {
  const t = await setup();
  try {
    assert.equal((await t.mint({}, { sid: "s1" })).status, 200);
    const r = await t.mint({}, { sid: "s2" });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, "STREAM_LIMIT_REACHED");
    assert.equal(r.json.maxStreams, 1);
    assert.equal(t.h.leaseStore.rows.size, 1);
  } finally { t.close(); }
});

test("mint with quality 1080 on Basic -> 403 QUALITY_NOT_ALLOWED; unknown quality 999 -> 400; Premium gets 1080", async () => {
  const t = await setup();
  try {
    const r = await t.mint({ quality: 1080 });
    assert.equal(r.status, 403);
    assert.equal(r.json.code, "QUALITY_NOT_ALLOWED");
    assert.equal((await t.mint({ quality: 999 })).status, 400);
    assert.equal(t.h.leaseStore.rows.size, 0);
  } finally { t.close(); }
  const p = await setup({ planCode: "premium" });
  try {
    const ok = await p.mint({ quality: 1080 });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.quality, 1080);
    assert.deepEqual(ok.json.availableQualities, [480, 720, 1080]);
  } finally { p.close(); }
});

test("quality switch: minting again replaces the lease (same session), never a second slot", async () => {
  const t = await setup({ planCode: "standard" });
  try {
    assert.equal((await t.mint({ quality: 720 })).json.quality, 720);
    assert.equal((await t.mint({ quality: 480 })).json.quality, 480);
    assert.equal(t.h.leaseStore.rows.size, 1);
  } finally { t.close(); }
});

test("file route: serves the rendition of the TOKEN's quality (never the query string)", async () => {
  const t = await setup({ planCode: "premium" });
  try {
    const m = await t.mint({ quality: 720 });
    const sneaky = `${m.json.url}&quality=1080&q=1080&file=m-1080.mp4`;
    const r = await t.play(sneaky);
    assert.equal(r.status, 200);
    assert.deepEqual(t.served, ["/uploads/videos/m-720.mp4"]);
    assert.match(r.headers.get("cache-control"), /private/);
    assert.doesNotMatch(r.headers.get("cache-control"), /public/);
  } finally { t.close(); }
});

test("file route with no live lease -> 403 STREAM_LEASE_EXPIRED; the file is not served", async () => {
  const t = await setup();
  try {
    const m = await t.mint();
    await t.call("POST", "/api/stream/lease/release", { b: "{}" });
    const r = await t.play(m.json.url);
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, "STREAM_LEASE_EXPIRED");
    assert.equal(t.served.length, 0);
  } finally { t.close(); }
});

test("file route does NOT extend the lease: it expires after the TTL even while the file is requested", async () => {
  const t = await setup();
  try {
    const m = await t.mint();
    assert.equal((await t.play(m.json.url)).status, 200);
    t.h.clock.advance(60_000);
    assert.equal((await t.play(m.json.url)).status, 200); // still inside 75 s
    t.h.clock.advance(20_000); // 80 s since mint; the two file requests did not renew it
    assert.equal((await t.play(m.json.url)).status, 403);
  } finally { t.close(); }
});

test("a token without a q claim (old token) is refused by the file route; tampered tokens too", async () => {
  const t = await setup();
  try {
    const old = signStreamToken({ userId: "u1", profileId: PROFILE, contentType: "movie", contentId: MOVIE, sessionId: "s1" });
    assert.equal((await t.play(`/api/stream/${MOVIE}?t=${encodeURIComponent(old.token)}`)).status, 401);
    assert.equal((await t.play(`/api/stream/${MOVIE}?t=garbage`)).status, 401);
    assert.equal((await t.play(`/api/stream/${MOVIE}`)).status, 401);
  } finally { t.close(); }
});

test("admin tokens hold no lease and still play", async () => {
  const t = await setup({ subscribed: false });
  try {
    const m = await t.call("POST", "/api/stream/token", { role: "admin", b: JSON.stringify({ contentType: "movie", contentId: MOVIE, preview: true }) });
    assert.equal(m.status, 200);
    assert.equal(t.h.leaseStore.rows.size, 0);
    assert.equal((await t.play(m.json.url)).status, 200);
  } finally { t.close(); }
});

test("signed-out session (STREAM_CHECK_SESSION) -> 401 SESSION_REVOKED", async () => {
  let alive = true;
  const t = await setup({ sessionAlive: () => alive });
  try {
    const m = await t.mint();
    alive = false;
    const r = await t.play(m.json.url);
    assert.equal(r.status, 401);
    assert.equal((await r.json()).code, "SESSION_REVOKED");
  } finally { t.close(); }
});

test("unsafe stored rendition filenames are refused (.., slash, wrong extension)", async () => {
  for (const bad of ["../evil.mp4", "a/b.mp4", "a\\b.mp4", "x..y.mp4", "x.mkv", "", ".mp4/..", "/etc/passwd"]) {
    assert.equal(isSafeRenditionFilename(bad), false, bad);
  }
  assert.equal(isSafeRenditionFilename("movie_01-720.mp4"), true);
  assert.equal(renditionFileFor({ content: { renditions: [{ quality: 720, filename: "../evil.mp4" }], videoUrl: "/uploads/videos/legacy.mp4" }, quality: 720 }), null);

  const t = await setup({ planCode: "premium" });
  try {
    const m = await t.mint({ quality: 720 });
    t.h.renditions[MOVIE] = [{ quality: 720, filename: "../../etc/passwd.mp4" }]; // stored value turned bad after minting
    const r = await t.play(m.json.url);
    assert.equal(r.status, 422);
    assert.equal(t.served.length, 0);
  } finally { t.close(); }
});

test("heartbeat: renews, returns { ok, expiresAt, maxStreams }; 404 for someone else's profile; strict body", async () => {
  const t = await setup();
  try {
    await t.mint();
    t.h.clock.advance(30_000);
    const r = await t.call("POST", "/api/stream/lease/heartbeat", { b: body() });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.maxStreams, 1);
    assert.ok(r.json.expiresAt);
    assert.match(r.r.headers.get("cache-control"), /no-store/);
    // renewed: still alive 70 s after the heartbeat
    t.h.clock.advance(70_000);
    assert.equal(await t.h.streamLeases.isLeaseAlive({ userId: "u1", sessionId: "s1" }), true);

    assert.equal((await t.call("POST", "/api/stream/lease/heartbeat", { b: body({ profileId: oid("c") }) })).status, 404);
    assert.equal((await t.call("POST", "/api/stream/lease/heartbeat", { b: body({ userId: "u2" }) })).status, 400);
    assert.equal((await t.call("POST", "/api/stream/lease/heartbeat", { b: body({ contentType: "series" }) })).status, 400);
    assert.equal((await t.call("POST", "/api/stream/lease/heartbeat", { user: null, b: body() })).status, 401);
  } finally { t.close(); }
});

test("heartbeat after the lease lapsed re-admits if there is room; otherwise 409", async () => {
  const t = await setup();
  try {
    await t.mint({}, { sid: "s1" });
    t.h.clock.advance(120_000); // lease expired while the tab slept
    const back = await t.call("POST", "/api/stream/lease/heartbeat", { b: body() });
    assert.equal(back.status, 200);
    assert.equal(await t.h.streamLeases.isLeaseAlive({ userId: "u1", sessionId: "s1" }), true);
    // another device is now watching; the sleeper cannot take a second Basic slot
    const other = await t.call("POST", "/api/stream/lease/heartbeat", { sid: "s2", b: body() });
    assert.equal(other.status, 409);
    assert.equal(other.json.code, "STREAM_LIMIT_REACHED");
  } finally { t.close(); }
});

test("heartbeat after the subscription ended -> 402 and the lease is deleted", async () => {
  const t = await setup();
  try {
    await t.mint();
    assert.equal(t.h.leaseStore.rows.size, 1);
    t.h.clock.advance(45 * 24 * 3600 * 1000); // far past period end + grace
    const r = await t.call("POST", "/api/stream/lease/heartbeat", { b: body() });
    assert.equal(r.status, 402);
    assert.equal(r.json.code, "SUBSCRIPTION_REQUIRED");
    assert.equal(t.h.leaseStore.rows.size, 0);
  } finally { t.close(); }
});

test("release twice -> 204 both times (also with no lease and with no body); frees the slot", async () => {
  const t = await setup();
  try {
    await t.mint({}, { sid: "s1" });
    for (let i = 0; i < 2; i += 1) {
      const r = await t.call("POST", "/api/stream/lease/release", { b: "{}" });
      assert.equal(r.status, 204);
      assert.equal(r.text, "");
    }
    assert.equal((await t.call("POST", "/api/stream/lease/release")).status, 204); // no body at all
    assert.equal((await t.call("POST", "/api/stream/lease/release", { user: null })).status, 401);
    assert.equal((await t.call("POST", "/api/stream/lease/release", { b: JSON.stringify({ a: 1 }) })).status, 400);
    assert.equal((await t.mint({}, { sid: "s2" })).status, 200); // the slot is free again
  } finally { t.close(); }
});

test("GET /billing/streams: profile + device + title only, isThisDevice, never session ids or IPs", async () => {
  const t = await setup({ planCode: "standard" });
  try {
    await t.mint({}, { sid: "s1" });
    t.h.clock.advance(5_000);
    await t.mint({}, { sid: "s2" });
    const r = await t.call("GET", "/api/billing/streams", { sid: "s1" });
    assert.equal(r.status, 200);
    assert.match(r.r.headers.get("cache-control"), /no-store/);
    assert.equal(r.json.maxStreams, 2);
    assert.equal(r.json.streams.length, 2);
    assert.deepEqual(Object.keys(r.json.streams[0]).sort(), ["contentTitle", "deviceLabel", "isThisDevice", "lastSeenAt", "profileName"]);
    assert.equal(r.json.streams.filter((s) => s.isThisDevice).length, 1);
    assert.equal(r.json.streams.find((s) => s.isThisDevice).deviceLabel, "Chrome on Windows");
    assert.equal(r.json.streams[0].deviceLabel, "Safari on iPhone"); // newest first
    assert.ok(!/"s1"|"s2"|sessionId|"ip"|ipMasked|country|location/.test(r.text), r.text);
    assert.equal((await t.call("GET", "/api/billing/streams", { user: null })).status, 401);
  } finally { t.close(); }
});

test("heartbeat after a downgrade: the newer session over the new limit gets 409 and its lease is dropped", async () => {
  const t = await setup({ planCode: "standard" });
  try {
    assert.equal((await t.mint({}, { sid: "s1" })).status, 200);
    t.h.clock.advance(5_000);
    assert.equal((await t.mint({}, { sid: "s2" })).status, 200);
    // the plan drops to Basic (1 stream) at the next billing period
    const row = [...t.h.subscriptions.rows.values()][0];
    t.h.subscriptions.rows.set(String(row._id), { ...row, planCode: "basic", priceSnapshotPaise: 14900 });
    const newer = await t.call("POST", "/api/stream/lease/heartbeat", { sid: "s2", b: body() });
    assert.equal(newer.status, 409);
    assert.equal(newer.json.code, "STREAM_LIMIT_REACHED");
    assert.equal(newer.json.maxStreams, 1);
    assert.equal(await t.h.streamLeases.isLeaseAlive({ userId: "u1", sessionId: "s2" }), false);
    assert.equal((await t.call("POST", "/api/stream/lease/heartbeat", { sid: "s1", b: body() })).status, 200); // the older one keeps playing
  } finally { t.close(); }
});

test("a Range request does not extend the lease", async () => {
  const t = await setup();
  try {
    const m = await t.mint();
    t.h.clock.advance(60_000);
    assert.equal((await t.play(m.json.url, { headers: { range: "bytes=0-99" } })).status, 200);
    t.h.clock.advance(20_000); // 80 s after the mint; the ranged request at 60 s must not have renewed it
    assert.equal((await t.play(m.json.url, { headers: { range: "bytes=100-199" } })).status, 403);
  } finally { t.close(); }
});
