import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { createBillingStore, selectEntitlement } from "../lib/billing/billingStore.ts";

const ME = (over = {}) => ({
  subscription: { id: "s1", planCode: "standard", status: "active", cancelAtPeriodEnd: false, ...over.subscription },
  plan: { code: "standard", name: "Standard" }, pendingPlan: null,
  entitlement: { allowed: true, inGrace: false, planCode: "standard", maxStreams: 2, maxQuality: 720, accessEndsAt: "2026-12-30T00:00:00Z", reason: null, ...over.entitlement },
});
const CONFIG = { mode: "simulated", razorpayKeyId: null, currency: "INR", leaseHeartbeatSeconds: 30, leaseTtlSeconds: 75, graceDays: 3, simulateEnabled: true };
const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r)); };

const makeApi = (over = {}) => {
  const calls = { getMe: 0, getConfig: 0 };
  let me = ME();
  return {
    calls, setMe: (m) => { me = m; },
    getConfig: async () => { calls.getConfig += 1; return CONFIG; },
    getMe: async () => { calls.getMe += 1; return structuredClone(me); },
    ...over,
  };
};

test("nothing is called until start(): a logged-out user triggers no billing request", async () => {
  const api = makeApi();
  const store = createBillingStore({ api });
  await store.refresh(); await store.onFocus(); await store.applyMutation({ subscription: null });
  assert.deepEqual(api.calls, { getMe: 0, getConfig: 0 });
  assert.equal(store.getSnapshot().status, "idle");
});

test("start() loads config and /me once; a second start() does nothing", async () => {
  const api = makeApi();
  const store = createBillingStore({ api });
  await store.start(); await store.start();
  assert.deepEqual(api.calls, { getMe: 1, getConfig: 1 });
  const s = store.getSnapshot();
  assert.equal(s.status, "ready");
  assert.equal(s.me.subscription.planCode, "standard");
  assert.equal(s.config.graceDays, 3);
});

test("stop() (logout) clears the user's data, keeps public config, and ignores an answer still on the way", async () => {
  let release;
  const api = makeApi({ getMe: () => new Promise((res) => { release = () => res(ME()); }) });
  const store = createBillingStore({ api });
  const started = store.start();
  await flush();
  store.stop(); // logout while /me is in flight
  release(); await started; await flush();
  const s = store.getSnapshot();
  assert.equal(s.me, null, "the old user's /me must not appear");
  assert.equal(s.status, "idle");
});

test("account switch: stop() then start() shows only the new user's data", async () => {
  const api = makeApi();
  const store = createBillingStore({ api });
  await store.start();
  assert.equal(store.getSnapshot().me.subscription.planCode, "standard");
  store.stop();
  assert.equal(store.getSnapshot().me, null);
  api.setMe(ME({ subscription: { planCode: "basic" } }));
  await store.start();
  assert.equal(store.getSnapshot().me.subscription.planCode, "basic");
});

test("applyMutation: shows the response's subscription at once, then reloads /me for the full truth", async () => {
  const api = makeApi();
  const store = createBillingStore({ api });
  await store.start();
  const seen = [];
  store.subscribe(() => seen.push(store.getSnapshot().me?.subscription?.cancelAtPeriodEnd));
  api.setMe(ME({ subscription: { cancelAtPeriodEnd: true } }));
  const p = store.applyMutation({ subscription: { id: "s1", planCode: "standard", status: "active", cancelAtPeriodEnd: true } });
  assert.equal(store.getSnapshot().me.subscription.cancelAtPeriodEnd, true, "visible before the reload finishes");
  await p;
  assert.equal(api.calls.getMe, 2);
  assert.ok(seen.every((v) => v === true));
});

test("applyMutation with no usable response just reloads /me", async () => {
  const api = makeApi();
  const store = createBillingStore({ api });
  await store.start();
  await store.applyMutation(undefined);
  await store.applyMutation({});
  assert.equal(api.calls.getMe, 3);
});

test("a stale /me that was already running cannot overwrite the fresher one loaded after a mutation", async () => {
  const resolvers = [];
  const api = makeApi({ getMe: () => new Promise((res) => resolvers.push(res)) });
  const store = createBillingStore({ api });
  const started = store.start();
  await flush();
  resolvers[0](ME({ subscription: { planCode: "basic" } })); await started; // first load done
  const old = store.refresh(); await flush();           // refresh #1 starts (will be slow)
  const fresh = store.applyMutation({});                 // mutation forces refresh #2
  await flush();
  resolvers[2](ME({ subscription: { planCode: "premium" } })); await fresh;
  resolvers[1](ME({ subscription: { planCode: "stale" } })); await old; await flush();
  assert.equal(store.getSnapshot().me.subscription.planCode, "premium");
});

test("refresh calls share one request while it is running", async () => {
  let n = 0; let release;
  const api = makeApi({ getMe: () => { n += 1; return new Promise((res) => { release = () => res(ME()); }); } });
  const store = createBillingStore({ api });
  const s = store.start(); await flush();
  const a = store.refresh(); const b = store.refresh();
  release(); await Promise.all([s, a, b]);
  assert.equal(n, 1);
});

test("a failing /me keeps the last good data on screen and only changes the status", async () => {
  const api = makeApi();
  const store = createBillingStore({ api });
  await store.start();
  api.getMe = async () => { throw new Error("down"); };
  await store.refresh();
  const s = store.getSnapshot();
  assert.equal(s.status, "error");
  assert.equal(s.me.subscription.planCode, "standard");
  assert.equal(s.error.message, "down");
  api.getMe = async () => ME();
  await store.refresh();
  assert.equal(store.getSnapshot().status, "ready");
});

test("focus refresh happens at most once per 30 seconds", async () => {
  let t = 1_000_000;
  const api = makeApi();
  const store = createBillingStore({ api, now: () => t });
  await store.start();                       // t0: loaded
  t += 10_000; await store.onFocus();        // too soon
  assert.equal(api.calls.getMe, 1);
  t += 20_000; await store.onFocus();        // 30 s since the last load
  assert.equal(api.calls.getMe, 2);
  t += 5_000; await store.onFocus();
  assert.equal(api.calls.getMe, 2);
});

test("polling reloads /me every interval until stopped, and never after stop()", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const api = makeApi();
    const store = createBillingStore({ api });
    await store.start();
    const stopPolling = store.startPolling(60_000);
    mock.timers.tick(59_999); await flush();
    assert.equal(api.calls.getMe, 1);
    mock.timers.tick(1); await flush();
    assert.equal(api.calls.getMe, 2);
    mock.timers.tick(60_000); await flush();
    assert.equal(api.calls.getMe, 3);
    stopPolling();
    mock.timers.tick(600_000); await flush();
    assert.equal(api.calls.getMe, 3);
  } finally { mock.timers.reset(); }
});

test("selectEntitlement: loading until the first /me, then straight from the server's answer", async () => {
  assert.deepEqual(selectEntitlement({ me: null, status: "idle" }), { allowed: false, inGrace: false, planCode: null, maxStreams: 0, maxQuality: null, accessEndsAt: null, loading: true });
  assert.equal(selectEntitlement({ me: null, status: "loading" }).loading, true);
  assert.equal(selectEntitlement({ me: null, status: "error" }).loading, false);
  const e = selectEntitlement({ me: ME({ entitlement: { inGrace: true } }), status: "ready" });
  assert.deepEqual(e, { allowed: true, inGrace: true, planCode: "standard", maxStreams: 2, maxQuality: 720, accessEndsAt: "2026-12-30T00:00:00Z", loading: false });
  const none = selectEntitlement({ me: { subscription: null, plan: null, pendingPlan: null, entitlement: { allowed: false, reason: "no_subscription", planCode: null, maxStreams: 0, maxQuality: null, inGrace: false, accessEndsAt: null } }, status: "ready" });
  assert.equal(none.allowed, false);
  assert.equal(none.loading, false);
});

test("subscribers are told on every change and can unsubscribe", async () => {
  const api = makeApi();
  const store = createBillingStore({ api });
  let n = 0;
  const off = store.subscribe(() => { n += 1; });
  await store.start();
  assert.ok(n >= 2);
  off();
  const before = n;
  await store.refresh();
  assert.equal(n, before);
});
