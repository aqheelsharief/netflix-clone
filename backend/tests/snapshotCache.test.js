import test from "node:test";
import assert from "node:assert/strict";
import { createSnapshotCache } from "../services/recommendation/snapshotCache.js";

const clockAt = (start = 0) => {
  let now = start;
  const clock = () => now;
  clock.advance = (ms) => (now += ms);
  return clock;
};
const snap = (name) => ({ snapshotId: name });

test("TTL expiry follows the injected clock (no sleeping)", async () => {
  const clock = clockAt();
  const cache = createSnapshotCache({ ttlMs: 1000, maxEntries: 10, clock });
  let builds = 0;
  const compute = async () => snap(`s${++builds}`);
  const first = await cache.getOrCompute("p1", compute);
  assert.equal(first.cacheHit, false);
  clock.advance(999);
  assert.equal((await cache.getOrCompute("p1", compute)).cacheHit, true);
  clock.advance(2);
  const third = await cache.getOrCompute("p1", compute);
  assert.equal(third.cacheHit, false);
  assert.equal(builds, 2);
  assert.equal(third.snapshot.snapshotId, "s2");
});

test("LRU: beyond maxEntries the least recently used profile is dropped", async () => {
  const cache = createSnapshotCache({ ttlMs: 1e6, maxEntries: 2, clock: clockAt() });
  await cache.getOrCompute("a", async () => snap("a"));
  await cache.getOrCompute("b", async () => snap("b"));
  assert.ok(cache.get("a")); // touch a: b is now the oldest
  await cache.getOrCompute("c", async () => snap("c"));
  assert.equal(cache.size(), 2);
  assert.equal(cache.get("b"), undefined);
  assert.ok(cache.get("a"));
  assert.ok(cache.get("c"));
});

test("in-flight sharing: two simultaneous calls run ONE compute", async () => {
  const cache = createSnapshotCache({ ttlMs: 1e6, clock: clockAt() });
  let runs = 0;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const compute = async () => {
    runs++;
    await gate;
    return snap("shared");
  };
  const a = cache.getOrCompute("p", compute);
  const b = cache.getOrCompute("p", compute);
  release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(runs, 1);
  assert.equal(ra.snapshot, rb.snapshot);
});

test("invalidate bumps ver and drops the snapshot; a build started earlier is not stored", async () => {
  const cache = createSnapshotCache({ ttlMs: 1e6, clock: clockAt() });
  await cache.getOrCompute("p", async () => snap("old"));
  assert.equal(cache.version("p"), 0);
  cache.invalidate("p");
  assert.equal(cache.version("p"), 1);
  assert.equal(cache.get("p"), undefined);

  // late compute: invalidated while building -> result discarded, one rebuild
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let runs = 0;
  const pending = cache.getOrCompute("q", async () => {
    runs++;
    if (runs === 1) await gate;
    return snap(`build${runs}`);
  });
  cache.invalidate("q");
  release();
  const result = await pending;
  assert.equal(runs, 2);
  assert.equal(result.snapshot.snapshotId, "build2");
  assert.equal(cache.get("q").snapshotId, "build2");
});

test("invalidateAll clears every profile and bumps every version", async () => {
  const cache = createSnapshotCache({ ttlMs: 1e6, clock: clockAt() });
  await cache.getOrCompute("a", async () => snap("a"));
  await cache.getOrCompute("b", async () => snap("b"));
  cache.invalidateAll();
  assert.equal(cache.size(), 0);
  assert.equal(cache.version("a"), 1);
  assert.equal(cache.version("b"), 1);
});

test("a failed compute is not cached and the next call retries", async () => {
  const cache = createSnapshotCache({ ttlMs: 1e6, clock: clockAt() });
  await assert.rejects(cache.getOrCompute("p", async () => Promise.reject(new Error("db down"))), /db down/);
  assert.equal(cache.get("p"), undefined);
  const ok = await cache.getOrCompute("p", async () => snap("fine"));
  assert.equal(ok.snapshot.snapshotId, "fine");
});

test("version survives eviction", async () => {
  const cache = createSnapshotCache({ ttlMs: 1e6, maxEntries: 1, clock: clockAt() });
  await cache.getOrCompute("a", async () => snap("a"));
  cache.invalidate("a");
  await cache.getOrCompute("b", async () => snap("b")); // evicts nothing for a (already gone)
  assert.equal(cache.version("a"), 1);
});
