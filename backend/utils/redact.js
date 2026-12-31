// Cleans the `meta` object of an audit row: no secrets, bounded size.
const SECRET_KEY = /pass(word)?|hash|salt|token|secret|jwt|authorization|cookie|signature|cvv|^sid$|^ip$|rawip|fingerprint/i;

const walk = (value, depth, seen) => {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > 200 ? `${value.slice(0, 200)}...` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return undefined;
  if (typeof value.toHexString === "function") return value.toHexString();
  if (seen.has(value)) return "[circular]";
  if (depth >= 3) return "[too deep]";
  seen.add(value);
  const out = Array.isArray(value)
    ? value.slice(0, 100).map((v) => walk(v, depth + 1, seen)) // 100 = bulk cap, so no id is lost
    : Object.fromEntries(Object.entries(value).filter(([k]) => !SECRET_KEY.test(k)).map(([k, v]) => [k, walk(v, depth + 1, seen)]));
  seen.delete(value);
  return out;
};

export const redactDetails = (value) => {
  if (value === undefined || value === null) return null;
  const out = walk(value, 0, new Set());
  return JSON.stringify(out ?? null).length > 4096 ? { truncated: true } : out;
};
