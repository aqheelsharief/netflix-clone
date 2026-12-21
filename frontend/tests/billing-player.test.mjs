import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { getPlayGate, SUBSCRIBE_HREF, SUBSCRIBE_LABEL } from "../lib/billing/playGate.ts";
import { classifyPlaybackError, getBlockedView } from "../lib/billing/playbackBlocked.ts";
import { createStreamLease, createLeaseReleaser } from "../lib/billing/streamLease.ts";
import { getQualityMenu, loadStoredQuality, saveStoredQuality, mintWithFallback, createQualitySwitcher, createRecoveryLimiter, QUALITY_STORAGE_KEY, planUnlocking } from "../lib/billing/qualityMenu.ts";

const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const err = (status, code) => ({ response: { status, data: { code } } });

// ---------- gate ----------
test("gate: label and destination for every entitlement state and for an admin", () => {
  const g = (allowed, loading, isAdmin = false) => getPlayGate({ entitlement: { allowed, loading }, isAdmin });
  const ok = g(true, false);
  assert.deepEqual([ok.state, ok.canPlay, ok.label("Play"), ok.href("/watch/1")], ["play", true, "Play", "/watch/1"]);
  const no = g(false, false);
  assert.deepEqual([no.state, no.canPlay, no.disabled, no.label("Play"), no.href("/watch/1")], ["subscribe", false, false, SUBSCRIBE_LABEL, SUBSCRIBE_HREF]);
  assert.equal(SUBSCRIBE_LABEL, "Subscribe to watch");
  assert.equal(SUBSCRIBE_HREF, "/pricing?reason=watch");
  const load = g(false, true);
  assert.deepEqual([load.state, load.disabled, load.canPlay], ["loading", true, false]);
  const admin = g(false, false, true);
  assert.deepEqual([admin.state, admin.canPlay, admin.label("Play")], ["play", true, "Play"]);
  assert.equal(g(false, true, true).state, "play", "an admin never waits on billing");
});

// ---------- blocked screens ----------
test("classify + blocked views", () => {
  assert.equal(classifyPlaybackError(err(402, "SUBSCRIPTION_REQUIRED")), "subscription");
  assert.equal(classifyPlaybackError(err(402)), "subscription");
  assert.equal(classifyPlaybackError(err(409, "STREAM_LIMIT_REACHED")), "limit");
  assert.equal(classifyPlaybackError(err(403, "QUALITY_NOT_ALLOWED")), "quality");
  assert.equal(classifyPlaybackError(err(403, "CONTENT_RESTRICTED")), "other");
  assert.equal(classifyPlaybackError(new Error("offline")), "other");
  assert.equal(classifyPlaybackError(null), "other");

  const sub = getBlockedView("subscription");
  assert.equal(sub.title, "Subscribe to watch");
  assert.deepEqual(sub.buttons.map((b) => b.id), ["view_plans", "try_again", "back"]);
  assert.equal(getBlockedView("subscription", { midPlayback: true }).title, "Your subscription has ended");
  const lim = getBlockedView("limit", { maxStreams: 2 });
  assert.equal(lim.message, "Too many screens. Your plan allows 2 at once.");
  assert.deepEqual(lim.buttons.map((b) => b.id), ["try_again", "manage_plan", "back"]);
  assert.match(getBlockedView("limit").message, /a limited number of screens/);
});

// ---------- lease ----------
function lease(over = {}) {
  const log = { beats: 0, released: 0, blocked: [], recovered: 0, inFlight: 0, maxInFlight: 0 };
  let t = 0;
  const l = createStreamLease({
    heartbeat: over.heartbeat ?? (async () => {
      log.beats++; log.inFlight++; log.maxInFlight = Math.max(log.maxInFlight, log.inFlight);
      await Promise.resolve(); await Promise.resolve();
      log.inFlight--;
    }),
    release: () => log.released++,
    classify: classifyPlaybackError,
    onBlocked: (k) => log.blocked.push(k),
    onRecovered: () => log.recovered++,
    now: () => t,
    ...over.deps,
  });
  return { l, log, setNow: (x) => (t = x) };
}
const tick = async (ms) => { mock.timers.tick(ms); await settle(); };

test("lease: starts after mint, beats every 30 s, never overlaps", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { l, log } = lease();
    l.start();
    await tick(29_999); assert.equal(log.beats, 0);
    await tick(1); assert.equal(log.beats, 1);
    await tick(30_000); assert.equal(log.beats, 2);
    await tick(30_000); assert.equal(log.beats, 3);
    assert.equal(log.maxInFlight, 1);
    l.stop();
    await tick(120_000); assert.equal(log.beats, 3);
  } finally { mock.timers.reset(); }
});

test("lease: keeps beating while paused for 5 minutes, then stops; resume beats immediately", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { l, log, setNow } = lease();
    l.start();
    l.setPlaying(false); setNow(0);
    for (let i = 1; i <= 10; i++) { setNow(i * 30_000); await tick(30_000); }
    assert.equal(log.beats, 10, "beat through the 5 minute grace");
    setNow(11 * 30_000); await tick(30_000);
    assert.equal(log.beats, 10, "past 5 minutes: quiet");
    await tick(120_000); assert.equal(log.beats, 10);
    l.setPlaying(true); await settle();
    assert.equal(log.beats, 11, "resume: one immediately");
    await tick(30_000); assert.equal(log.beats, 12, "and the schedule is back");
  } finally { mock.timers.reset(); }
});

test("lease: 402 / 409 pause + report; network error and 5xx change nothing; Try again recovers", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let answer = "network";
    const { l, log } = lease({
      heartbeat: async () => {
        if (answer === "network") throw new Error("offline");
        if (answer === "5xx") throw err(503);
        if (answer === "402") throw err(402, "SUBSCRIPTION_REQUIRED");
        if (answer === "409") throw err(409, "STREAM_LIMIT_REACHED");
      },
    });
    l.start();
    await tick(30_000); await tick(30_000);
    assert.deepEqual(log.blocked, [], "a network error never blocks");
    answer = "5xx"; await tick(30_000);
    assert.deepEqual(log.blocked, []);
    answer = "402"; await tick(30_000);
    assert.deepEqual(log.blocked, ["subscription"]);
    await tick(120_000);
    assert.deepEqual(log.blocked, ["subscription"], "blocked: no more beats until Try again");
    answer = "409"; l.retryNow(); await settle();
    assert.deepEqual(log.blocked, ["subscription", "limit"]);
    answer = "ok"; l.retryNow(); await settle();
    assert.equal(log.recovered, 1);
    answer = "402"; await tick(30_000);
    assert.equal(log.blocked.length, 3, "beating again after recovery");
  } finally { mock.timers.reset(); }
});

test("lease: release once on stop; not at all with keepLease; pagehide always", () => {
  const a = lease(); a.l.start(); a.l.stop(); a.l.stop();
  assert.equal(a.log.released, 1);
  const b = lease(); b.l.start(); b.l.stop({ keepLease: true });
  assert.equal(b.log.released, 0);
  b.l.releaseNow(); b.l.releaseNow();
  assert.equal(b.log.released, 1);
});

test("releaser: POST with keepalive, auth header, never throws", async () => {
  const calls = [];
  createLeaseReleaser({ fetchFn: async (u, i) => calls.push([u, i]), getToken: () => "tok", baseUrl: "http://x/api" })();
  assert.equal(calls[0][0], "http://x/api/stream/lease/release");
  assert.equal(calls[0][1].method, "POST");
  assert.equal(calls[0][1].keepalive, true);
  assert.equal(calls[0][1].headers.Authorization, "Bearer tok");
  assert.doesNotThrow(() => createLeaseReleaser({ fetchFn: () => { throw new Error("x"); }, getToken: () => { throw new Error("y"); }, baseUrl: "" })());
  assert.doesNotThrow(() => createLeaseReleaser({ fetchFn: async () => { throw new Error("x"); }, getToken: () => null, baseUrl: "" })());
  await settle();
});

// ---------- quality ----------
const PLANS = [{ name: "Basic", maxQuality: 480, pricePaise: 14900 }, { name: "Standard", maxQuality: 720, pricePaise: 29900 }, { name: "Premium", maxQuality: 1080, pricePaise: 49900 }];

test("quality menu: hidden for one or no rendition; locked rows with the unlocking plan", () => {
  assert.equal(getQualityMenu({ available: [], maxQuality: 480, selected: null }), null);
  assert.equal(getQualityMenu({ available: [720], maxQuality: 720, selected: null }), null);
  assert.equal(getQualityMenu({ available: [720, 720], maxQuality: 720, selected: null }), null);
  const m = getQualityMenu({ available: [1080, 480, 720], maxQuality: 480, selected: null, plans: PLANS });
  assert.deepEqual(m.options.map((o) => [o.label, o.locked, o.hint, o.selected]), [
    ["Auto", false, null, true], ["480p", false, null, false], ["720p HD", true, "Standard", false], ["1080p Full HD", true, "Premium", false],
  ]);
  assert.equal(m.announce, "Quality: Auto");
  assert.equal(getQualityMenu({ available: [480, 720], maxQuality: 720, selected: 720 }).announce, "Quality: 720p HD");
  assert.equal(planUnlocking(1080, PLANS), "Premium");
  assert.equal(planUnlocking(2160, PLANS), null);
});

test("quality storage: remembered, and a broken storage is tolerated", () => {
  const mem = new Map();
  const ok = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  saveStoredQuality(ok, 720);
  assert.equal(mem.get(QUALITY_STORAGE_KEY), "720");
  assert.equal(loadStoredQuality(ok), 720);
  saveStoredQuality(ok, null);
  assert.equal(loadStoredQuality(ok), null);
  mem.set(QUALITY_STORAGE_KEY, "junk");
  assert.equal(loadStoredQuality(ok), null);
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
  assert.doesNotThrow(() => saveStoredQuality(broken, 480));
  assert.equal(loadStoredQuality(broken), null);
  assert.equal(loadStoredQuality(null), null);
});

test("QUALITY_NOT_ALLOWED leads to one automatic re-mint with no quality", async () => {
  const asked = [];
  const mint = async (q) => { asked.push(q); if (q === 1080) throw err(403, "QUALITY_NOT_ALLOWED"); return { quality: 480 }; };
  const r = await mintWithFallback({ mint, quality: 1080, isQualityRefused: (e) => classifyPlaybackError(e) === "quality" });
  assert.deepEqual(asked, [1080, undefined]);
  assert.equal(r.fellBack, true);
  assert.equal(r.grant.quality, 480);
  const asked2 = [];
  const r2 = await mintWithFallback({ mint: async (q) => (asked2.push(q), { quality: 720 }), quality: null, isQualityRefused: () => false });
  assert.deepEqual(asked2, [undefined]);
  assert.equal(r2.fellBack, false);
  await assert.rejects(mintWithFallback({ mint: async () => { throw err(402, "SUBSCRIPTION_REQUIRED"); }, quality: 720, isQualityRefused: (e) => classifyPlaybackError(e) === "quality" }));
});

test("switching: a double click mints once, last choice wins, failure keeps the old source", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const log = { minted: [], applied: [], failed: [], busy: [] };
    let fail = false;
    const sw = createQualitySwitcher({
      mint: async (q) => { log.minted.push(q); if (fail) throw new Error("x"); return { q }; },
      apply: (g, q) => log.applied.push(q),
      onBusy: (b) => log.busy.push(b),
      onFail: (q) => log.failed.push(q),
      debounceMs: 400,
    });
    sw.choose(480); sw.choose(720); sw.choose(720);
    await tick(399); assert.deepEqual(log.minted, []);
    await tick(1);
    assert.deepEqual(log.minted, [720], "one mint, the last choice");
    assert.deepEqual(log.applied, [720]);
    assert.deepEqual(log.busy, [true, false]);
    fail = true;
    sw.choose(480); await tick(400);
    assert.deepEqual(log.failed, [480]);
    assert.deepEqual(log.applied, [720], "a failed switch applies nothing");
    sw.destroy();
  } finally { mock.timers.reset(); }
});

test("recovery limiter: two automatic recoveries per 60 s, the third shows 'Playback problem'", () => {
  let t = 0;
  const r = createRecoveryLimiter({ max: 2, windowMs: 60_000, now: () => t });
  assert.equal(r.allow(), true);
  t = 10_000; assert.equal(r.allow(), true);
  t = 20_000; assert.equal(r.allow(), false);
  t = 61_000; assert.equal(r.allow(), true, "the first one has aged out");
  r.reset(); t = 62_000;
  assert.equal(r.allow(), true); assert.equal(r.allow(), true); assert.equal(r.allow(), false);
});

test("lease: other errors (e.g. 403) never block; a slow heartbeat is never overlapped by resume or retry", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const a = lease({ heartbeat: async () => { throw err(403, "QUALITY_NOT_ALLOWED"); } });
    a.l.start(); await tick(30_000); await tick(30_000);
    assert.deepEqual(a.log.blocked, []);

    let release; let started = 0; let concurrent = 0; let peak = 0;
    const b = lease({ heartbeat: () => { started++; concurrent++; peak = Math.max(peak, concurrent); return new Promise((r) => { release = () => { concurrent--; r(); }; }); } });
    b.l.start();
    await tick(30_000);
    assert.equal(started, 1);
    b.l.setPlaying(false); b.l.setPlaying(true); b.l.retryNow(); await settle();
    assert.equal(started, 1, "no second request while one is in flight");
    release(); await settle();
    assert.equal(peak, 1);
    b.l.stop();
  } finally { mock.timers.reset(); }
});
