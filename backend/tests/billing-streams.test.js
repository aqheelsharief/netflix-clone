import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";

const DAY = 24 * 60 * 60 * 1000;
const SEC = 1000;
const MOVIE = { contentType: "movie", contentId: "m1" };
const rejects = (p, status, code) => assert.rejects(p, (e) => e.status === status && e.code === code);

const subscribe = async (h, { userId = "u1", planCode = "standard" } = {}) => {
  const { checkout } = await h.billing.subscribe({ userId, planCode });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  await h.billing.verifyCheckout({ userId, kind: "subscription", fields: r.checkoutFields });
};
const admit = (h, sessionId, { userId = "u1", maxStreams, content = MOVIE } = {}) =>
  h.streamLeases.admit({ userId, sessionId, profileId: "p1", content, quality: null, maxStreams });

// ---------- leases ----------
test("Basic: one stream. A second device is refused and its slot is not left behind", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "basic" });
  await admit(h, "s1", { maxStreams: 1 });
  await rejects(admit(h, "s2", { maxStreams: 1 }), 409, "STREAM_LIMIT_REACHED");
  assert.equal(h.leaseStore.rows.size, 1);
  assert.equal(await h.streamLeases.isLeaseAlive({ userId: "u1", sessionId: "s1" }), true);
  assert.equal(await h.streamLeases.isLeaseAlive({ userId: "u1", sessionId: "s2" }), false);
  await assert.rejects(admit(h, "s2", { maxStreams: 1 }), (e) => e.extra?.maxStreams === 1);
});

test("Standard: two streams, the third is refused and the first two keep playing", async () => {
  const h = await buildBillingHarness();
  await admit(h, "s1", { maxStreams: 2 });
  h.clock.advance(1000);
  await admit(h, "s2", { maxStreams: 2 });
  h.clock.advance(1000);
  await rejects(admit(h, "s3", { maxStreams: 2 }), 409, "STREAM_LIMIT_REACHED");
  assert.deepEqual([...h.leaseStore.rows.values()].map((r) => r.sessionId).sort(), ["s1", "s2"]);
});

test("no heartbeat for 75 s frees the slot; heartbeats keep it", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "basic" });
  await admit(h, "s1", { maxStreams: 1 });
  for (let i = 0; i < 6; i += 1) {
    h.clock.advance(30 * SEC);
    const beat = await h.streamLeases.heartbeat({ userId: "u1", sessionId: "s1" });
    assert.equal(beat.ok, true);
    assert.equal(beat.maxStreams, 1);
    await rejects(admit(h, "s2", { maxStreams: 1 }), 409, "STREAM_LIMIT_REACHED"); // still held after 3 minutes
  }
  h.clock.advance(76 * SEC); // the device went away
  assert.equal(await h.streamLeases.isLeaseAlive({ userId: "u1", sessionId: "s1" }), false);
  await admit(h, "s2", { maxStreams: 1 }); // slot is free again
});

test("an ended subscription fails the next heartbeat and drops the lease", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  await subscribe(h);
  await admit(h, "s1", { maxStreams: 2 });
  h.clock.advance(30 * SEC);
  assert.equal((await h.streamLeases.heartbeat({ userId: "u1", sessionId: "s1" })).ok, true);
  const row = [...h.subscriptions.rows.values()][0];
  row.currentPeriodEnd = new Date(h.clock.now().getTime() - 4 * DAY); // period and the 3 grace days are over
  h.clock.advance(30 * SEC);
  await rejects(h.streamLeases.heartbeat({ userId: "u1", sessionId: "s1" }), 402, "SUBSCRIPTION_REQUIRED");
  assert.equal(h.leaseStore.rows.size, 0);
});

test("a user with no subscription at all fails the heartbeat", async () => {
  const h = await buildBillingHarness();
  await rejects(h.streamLeases.heartbeat({ userId: "nobody", sessionId: "s1" }), 402, "SUBSCRIPTION_REQUIRED");
});

test("heartbeat after the lease lapsed re-admits with the request's content, or says the lease expired", async () => {
  const h = await buildBillingHarness();
  await subscribe(h);
  await admit(h, "s1", { maxStreams: 2 });
  h.clock.advance(100 * SEC);
  await rejects(h.streamLeases.heartbeat({ userId: "u1", sessionId: "s1" }), 403, "STREAM_LEASE_EXPIRED");
  const back = await h.streamLeases.heartbeat({ userId: "u1", sessionId: "s1", content: { profileId: "p1", ...MOVIE, quality: 720 } });
  assert.equal(back.ok, true);
  assert.equal(await h.streamLeases.isLeaseAlive({ userId: "u1", sessionId: "s1" }), true);
  assert.equal(h.leaseStore.rows.get("u1|s1").quality, 720);
});

test("re-admission can be refused when the other devices took the room meanwhile", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "basic" });
  await admit(h, "s1", { maxStreams: 1 });
  h.clock.advance(100 * SEC);
  await admit(h, "s2", { maxStreams: 1 });
  await rejects(h.streamLeases.heartbeat({ userId: "u1", sessionId: "s1", content: { profileId: "p1", ...MOVIE } }), 409, "STREAM_LIMIT_REACHED");
});

test("a plan downgrade takes effect at the next heartbeat: the newest stream stops", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "standard" });
  await admit(h, "s1", { maxStreams: 2 });
  h.clock.advance(1000);
  await admit(h, "s2", { maxStreams: 2 });
  [...h.subscriptions.rows.values()][0].planCode = "basic"; // what the renewal of a scheduled downgrade does
  h.clock.advance(30 * SEC);
  assert.equal((await h.streamLeases.heartbeat({ userId: "u1", sessionId: "s1" })).maxStreams, 1);
  await rejects(h.streamLeases.heartbeat({ userId: "u1", sessionId: "s2" }), 409, "STREAM_LIMIT_REACHED");
  assert.deepEqual([...h.leaseStore.rows.values()].map((r) => r.sessionId), ["s1"]);
});

test("two devices racing for the last slot: exactly one wins", async () => {
  const h = await buildBillingHarness();
  const results = await Promise.allSettled([admit(h, "a", { maxStreams: 1 }), admit(h, "b", { maxStreams: 1 })]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "STREAM_LIMIT_REACHED");
  assert.equal(h.leaseStore.rows.size, 1);
  const raced = await Promise.allSettled(["c", "d", "e", "f"].map((s) => admit(h, s, { userId: "u9", maxStreams: 2 })));
  assert.equal(raced.filter((r) => r.status === "fulfilled").length, 2);
  assert.equal([...h.leaseStore.rows.values()].filter((r) => r.userId === "u9").length, 2);
});

test("one session plays one thing: new content replaces the old lease and costs no extra slot", async () => {
  const h = await buildBillingHarness();
  await admit(h, "s1", { maxStreams: 1 });
  await admit(h, "s1", { maxStreams: 1, content: { contentType: "episode", contentId: "e7" } });
  assert.equal(h.leaseStore.rows.size, 1);
  assert.equal(h.leaseStore.rows.get("u1|s1").contentId, "e7");
});

test("release is idempotent; releaseAllForUser and releaseSessions free slots; applyEvent can use it as its lease store", async () => {
  const h = await buildBillingHarness();
  await admit(h, "s1", { maxStreams: 3 });
  await admit(h, "s2", { maxStreams: 3 });
  await admit(h, "s3", { maxStreams: 3 });
  await h.streamLeases.release({ userId: "u1", sessionId: "s1" });
  await h.streamLeases.release({ userId: "u1", sessionId: "s1" });
  assert.equal(h.leaseStore.rows.size, 2);
  await h.streamLeases.releaseSessions("u1", ["s2", "unknown"]);
  assert.deepEqual([...h.leaseStore.rows.values()].map((r) => r.sessionId), ["s3"]);
  await h.streamLeases.deleteByUserId("u1"); // the name applyEvent's leases:revoke effect calls
  assert.equal(h.leaseStore.rows.size, 0);
});

test("admins heartbeat without holding a lease", async () => {
  const h = await buildBillingHarness();
  const beat = await h.streamLeases.heartbeat({ userId: "admin1", sessionId: "s1", isAdmin: true });
  assert.equal(beat.ok, true);
  assert.equal(beat.maxStreams, null);
  assert.equal(h.leaseStore.rows.size, 0);
});

test("listActive returns only unexpired leases of that user", async () => {
  const h = await buildBillingHarness();
  await admit(h, "s1", { maxStreams: 3 });
  await admit(h, "x1", { userId: "u2", maxStreams: 3 });
  h.clock.advance(30 * SEC);
  await admit(h, "s2", { maxStreams: 3 });
  h.clock.advance(50 * SEC); // s1 is now 80 s old
  const active = await h.streamLeases.listActive("u1");
  assert.deepEqual(active.map((a) => a.sessionId), ["s2"]);
});

// ---------- entitlement + quality through assertCanStream / admitStream ----------
const content = (extra = {}) => ({ contentType: "movie", contentId: "m1", videoUrl: "/uploads/videos/m1.mp4", ...extra });
const user = (extra = {}) => ({ _id: "u1", role: "user", ...extra });
const R = (...q) => q.map((quality) => ({ quality, filename: `m1-${quality}.mp4` }));

test("assertCanStream: no subscription is 402, an active one passes and the old 3-argument call still works", async () => {
  const h = await buildBillingHarness();
  await rejects(h.entitlement.assertCanStream({ user: user(), profile: {}, content: content() }), 402, "SUBSCRIPTION_REQUIRED");
  await subscribe(h);
  const out = await h.entitlement.assertCanStream({ user: user(), profile: {}, content: content() });
  assert.equal(out.entitlement.allowed, true);
  assert.equal(out.entitlement.maxStreams, 2);
  assert.equal(out.grantedQuality, null); // legacy single file
  assert.equal(out.rendition.videoUrl, "/uploads/videos/m1.mp4");
});

test("assertCanStream is read-only: no lease row is written", async () => {
  const h = await buildBillingHarness();
  await subscribe(h);
  await h.entitlement.assertCanStream({ user: user(), profile: {}, content: content() });
  assert.equal(h.leaseStore.rows.size, 0);
});

test("grace period still streams; after the grace the user is back to 402; a cancelled user keeps access until the period ends", async () => {
  const h = await buildBillingHarness({ graceDays: 3 });
  await subscribe(h);
  const can = () => h.entitlement.assertCanStream({ user: user(), profile: {}, content: content() });
  await h.billing.cancel({ userId: "u1" });
  h.clock.advance(20 * DAY);
  await can();
  h.clock.advance(12 * DAY); // period over; people who chose to leave get no grace
  await rejects(can(), 402, "SUBSCRIPTION_REQUIRED");

  const g = await buildBillingHarness({ graceDays: 3 });
  await subscribe(g, { userId: "u1" });
  g.clock.advance(31 * DAY + 2 * DAY); // inside grace
  await g.entitlement.assertCanStream({ user: user(), profile: {}, content: content() });
  g.clock.advance(2 * DAY);
  await rejects(g.entitlement.assertCanStream({ user: user(), profile: {}, content: content() }), 402, "SUBSCRIPTION_REQUIRED");
});

test("admins bypass the subscription and take no stream slot (D26)", async () => {
  const h = await buildBillingHarness();
  const admin = user({ _id: "admin1", role: "admin" });
  const out = await h.entitlement.assertCanStream({ user: admin, profile: {}, content: content({ renditions: R(480, 720, 1080) }) });
  assert.equal(out.grantedQuality, 1080);
  assert.equal(await h.entitlement.admitStream({ user: admin, session: { sid: "s1" }, profile: { _id: "p1" }, content: content(), grantedQuality: 1080, entitlement: out.entitlement }), null);
  assert.equal(h.leaseStore.rows.size, 0);
});

test("admitStream takes the slot after the check, and refuses when the plan is full", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "basic" });
  const { entitlement, grantedQuality } = await h.entitlement.assertCanStream({ user: user(), profile: {}, content: content() });
  await h.entitlement.admitStream({ user: user(), session: { sid: "s1" }, profile: { _id: "p1" }, content: content(), grantedQuality, entitlement });
  assert.equal(h.leaseStore.rows.size, 1);
  await rejects(h.entitlement.admitStream({ user: user(), session: { sid: "s2" }, profile: { _id: "p1" }, content: content(), grantedQuality, entitlement }), 409, "STREAM_LIMIT_REACHED");
  await rejects(h.entitlement.admitStream({ user: user(), session: {}, profile: { _id: "p1" }, content: content(), grantedQuality, entitlement }), 401, "UNAUTHORIZED");
});

test("quality: Standard (720) with 480/720/1080 files", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "standard" });
  h.renditions.m1 = R(480, 720, 1080);
  const ask = (requestedQuality) => h.entitlement.assertCanStream({ user: user(), profile: {}, content: content(), requestedQuality });
  const best = await ask(undefined);
  assert.equal(best.grantedQuality, 720);
  assert.deepEqual(best.availableQualities, [480, 720]);
  assert.equal(best.rendition.videoUrl, "/uploads/videos/m1-720.mp4");
  assert.equal((await ask(480)).grantedQuality, 480);
  await rejects(ask(1080), 403, "QUALITY_NOT_ALLOWED");
  await rejects(ask(1000), 400, "VALIDATION_ERROR");
});

test("quality: nearest lower, lowest allowed, D25 lowest when everything is above the cap, legacy unenforceable", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "premium" });
  const ask = (renditions, requestedQuality) => h.entitlement.assertCanStream({ user: user(), profile: {}, content: content({ renditions }), requestedQuality });
  assert.equal((await ask(R(480, 720), 1080)).grantedQuality, 720); // asked 1080, content tops out at 720
  assert.equal((await ask(R(720), 480)).grantedQuality, 720); // nothing lower exists: the lowest there is
  assert.equal((await ask(R(480, 1080), 720)).grantedQuality, 480); // nearest lower

  const b = await buildBillingHarness();
  await subscribe(b, { planCode: "basic" });
  const only1080 = await b.entitlement.assertCanStream({ user: user(), profile: {}, content: content({ renditions: R(1080) }) });
  assert.equal(only1080.grantedQuality, 1080); // D25
  assert.ok(b.logs.some((l) => l.includes("quality_cap_exceeded")));
  const legacy = await b.entitlement.assertCanStream({ user: user(), profile: {}, content: content() });
  assert.equal(legacy.grantedQuality, null);
  assert.ok(b.logs.some((l) => l.includes("quality_cap_unenforceable")));
});

test("quality: malformed renditions are ignored rather than trusted", async () => {
  const h = await buildBillingHarness();
  await subscribe(h, { planCode: "premium" });
  const bad = [{ quality: 4000, filename: "x.mp4" }, { quality: 720, filename: "" }, null, { quality: 480, filename: "m1-480.mp4" }];
  const out = await h.entitlement.assertCanStream({ user: user(), profile: {}, content: content({ renditions: bad }) });
  assert.equal(out.grantedQuality, 480);
});
