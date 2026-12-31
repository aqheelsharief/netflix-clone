// Small per-process TTL cache with single flight. Lost on restart, which is fine.
export const createTtlCache = ({ ttlMs, maxEntries, now = () => Date.now() }) => {
  const entries = new Map();
  return {
    async get(key, load) {
      const hit = entries.get(key);
      if (hit && now() - hit.at < ttlMs) return { value: await hit.promise, cached: true, at: hit.at };
      const entry = { at: now(), promise: load() };
      entries.delete(key);
      entries.set(key, entry);
      if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
      try {
        return { value: await entry.promise, cached: false, at: entry.at };
      } catch (error) {
        entries.delete(key); // never cache a failure
        throw error;
      }
    },
    clear: () => entries.clear(),
  };
};
