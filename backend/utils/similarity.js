// Small pure helpers for comparing genres, cast names and languages. No DB, no randomness.

// Compare text case-insensitively and ignore surrounding spaces: " Sci-Fi " equals "sci-fi".
export const norm = (value) => String(value ?? "").trim().toLowerCase();

export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Cosine similarity of two Map<string, number>. 0 when either vector has zero length.
// For non-negative values the result is between 0 and 1.
export const cosine = (mapA, mapB) => {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [key, value] of mapA) {
    normA += value * value;
    if (mapB.has(key)) dot += value * mapB.get(key);
  }
  for (const value of mapB.values()) normB += value * value;
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

const toSet = (list) => new Set((list ?? []).map(norm).filter(Boolean));

// |A ∩ B| / |A ∪ B| on the normalized sets. 0 when both are empty.
export const jaccard = (listA, listB) => {
  const a = toSet(listA);
  const b = toSet(listB);
  if (a.size === 0 && b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return shared / (a.size + b.size - shared);
};

// |A ∩ B| / |A|. "How much of A is covered by B". 0 when A is empty.
export const overlap = (listA, listB) => {
  const a = toSet(listA);
  const b = toSet(listB);
  if (a.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return shared / a.size;
};
