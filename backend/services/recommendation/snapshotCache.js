/*
| Per-profile snapshot cache (doc 2, 5.1). Pure: the clock is injected, nothing sleeps.
|
|   get(id)                  live snapshot or undefined (does not compute)
|   set(id, snapshot)        store; evicts the least recently used entry beyond maxEntries
|   getOrCompute(id, fn)     cached -> return; building -> share the same promise; else build
|   invalidate(id)           ver++ and drop the snapshot; a build already running finishes but is NOT stored
|   invalidateAll()          same, for every known profile
|   version(id), size()
|
| Per Node process: with several instances each has its own cache (README note). Errors are never cached.
*/
export const createSnapshotCache = ({ ttlMs, maxEntries = 500, clock = () => Date.now() } = {}) => {
  const store = new Map(); // id -> { snapshot, at }  (insertion order = LRU order)
  const versions = new Map(); // id -> number, survives eviction
  const inflight = new Map(); // `${id}:${ver}` -> Promise

  const version = (id) => versions.get(String(id)) ?? 0;
  const bump = (id) => versions.set(String(id), version(id) + 1);

  const fresh = (entry, id) => entry && entry.snapshot.ver === version(id) && clock() - entry.at < ttlMs;

  const touch = (id, entry) => {
    store.delete(id);
    store.set(id, entry);
  };

  const evict = () => {
    for (const key of store.keys()) {
      if (store.size <= maxEntries) break;
      // A profile whose build is running is never evicted (its result is about to be stored).
      const building = [...inflight.keys()].some((k) => k.startsWith(`${key}:`));
      if (!building) store.delete(key);
    }
  };

  const get = (rawId) => {
    const id = String(rawId);
    const entry = store.get(id);
    if (!fresh(entry, id)) {
      if (entry) store.delete(id);
      return undefined;
    }
    touch(id, entry);
    return entry.snapshot;
  };

  const set = (rawId, snapshot) => {
    const id = String(rawId);
    touch(id, { snapshot, at: clock() });
    evict();
  };

  const invalidate = (rawId) => {
    const id = String(rawId);
    bump(id);
    store.delete(id);
  };

  const invalidateAll = () => {
    const ids = new Set([...versions.keys(), ...store.keys()]);
    for (const id of ids) bump(id);
    store.clear();
  };

  // The snapshot's own `ver` is stamped here, so a late build can be recognised as stale.
  const getOrCompute = async (rawId, computeFn) => {
    const id = String(rawId);
    const cached = get(id);
    if (cached) return { snapshot: cached, cacheHit: true };

    for (let attempt = 0; attempt < 2; attempt++) {
      const ver = version(id);
      const key = `${id}:${ver}`;
      let promise = inflight.get(key);
      if (!promise) {
        promise = (async () => {
          try {
            const snapshot = await computeFn();
            return { ...snapshot, ver };
          } finally {
            inflight.delete(key);
          }
        })();
        inflight.set(key, promise);
      }
      const snapshot = await promise; // a failure rejects and nothing is stored
      if (version(id) === ver) {
        const entry = store.get(id);
        if (!(entry && entry.snapshot === snapshot)) set(id, snapshot);
        return { snapshot, cacheHit: false };
      }
      // Invalidated while building: that result is stale. Rebuild once; a second race returns the
      // fresh-enough result without storing it.
      if (attempt === 1) return { snapshot, cacheHit: false };
    }
    /* c8 ignore next */
    throw new Error("unreachable");
  };

  return { get, set, getOrCompute, invalidate, invalidateAll, version, size: () => store.size };
};
