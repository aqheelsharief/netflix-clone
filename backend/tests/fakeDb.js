// Tiny in-memory stand-in for Mongoose models, just enough Mongo filter language for the Task 5 services:
// equality (null matches a missing field), $in, $gt, $gte, $lt, $lte, $or, $and, $type is ignored.
// Documents are plain objects; ids are compared as strings.
const str = (v) => (v === null || v === undefined ? v : typeof v === "object" && !(v instanceof Date) ? String(v) : v);
const num = (v) => (v instanceof Date ? v.getTime() : v);

const matchValue = (actual, cond) => {
  if (Array.isArray(actual) && !(cond !== null && typeof cond === "object" && Object.keys(cond).some((k) => k.startsWith("$")))) {
    return actual.map(str).includes(str(cond)); // Mongo: equality on an array field means "contains"
  }
  if (Array.isArray(actual) && cond && typeof cond === "object" && "$in" in cond) {
    return actual.some((v) => cond.$in.map(str).includes(str(v)));
  }
  if (cond !== null && typeof cond === "object" && !(cond instanceof Date) && Object.keys(cond).some((k) => k.startsWith("$"))) {
    return Object.entries(cond).every(([op, arg]) => {
      switch (op) {
        case "$in": return arg.map(str).includes(str(actual));
        case "$gt": return actual != null && num(actual) > num(arg);
        case "$gte": return actual != null && num(actual) >= num(arg);
        case "$lt": return actual != null && num(actual) < num(arg);
        case "$lte": return actual != null && num(actual) <= num(arg);
        case "$type": return true;
        case "$ne": return str(actual) !== str(arg);
        case "$nin": return !arg.map(str).includes(str(actual));
        case "$regex": return new RegExp(arg, cond.$options ?? "").test(actual ?? "");
        case "$options": return true;
        default: throw new Error(`fakeDb: unsupported operator ${op}`);
      }
    });
  }
  if (cond === null) return actual === null || actual === undefined;
  return str(actual) === str(cond);
};

export const matches = (doc, filter = {}) =>
  Object.entries(filter).every(([key, cond]) => {
    if (key === "$or") return cond.some((f) => matches(doc, f));
    if (key === "$and") return cond.every((f) => matches(doc, f));
    return matchValue(doc[key], cond);
  });

const sortDocs = (docs, sort) => {
  if (!sort) return docs;
  const keys = Object.entries(sort);
  return [...docs].sort((a, b) => {
    for (const [k, dir] of keys) {
      const x = num(a[k]);
      const y = num(b[k]);
      if (x < y) return -dir;
      if (x > y) return dir;
    }
    return 0;
  });
};

const query = (compute) => {
  const state = { sort: null, skip: 0, limit: Infinity };
  const q = {
    sort(s) { state.sort = s; return q; },
    skip(n) { state.skip = n; return q; },
    limit(n) { state.limit = n; return q; },
    select() { return q; },
    lean() { return q; },
    then(resolve, reject) {
      return Promise.resolve(compute(state)).then(resolve, reject);
    },
  };
  return q;
};

export const fakeModel = (initial = []) => {
  const docs = initial.map((d) => ({ ...d }));
  const run = (filter, state) =>
    sortDocs(docs.filter((d) => matches(d, filter)), state.sort).slice(state.skip, state.skip + state.limit);
  return {
    docs,
    create: async (data) => { const d = { _id: `n${docs.length + 1}-${Math.random().toString(36).slice(2, 8)}`, ...data }; docs.push(d); return d; },
    find: (filter) => query((state) => run(filter, state)),
    findOne: (filter) => query((state) => run(filter, state)[0] ?? null),
    findById: (id) => query(() => docs.find((d) => str(d._id) === str(id)) ?? null),
    countDocuments: async (filter) => docs.filter((d) => matches(d, filter)).length,
    // Only the one pipeline the services use: $match then $group by a field with { $sum: 1 }.
    aggregate: async (pipeline) => {
      const matched = docs.filter((d) => matches(d, pipeline[0].$match));
      const field = pipeline[1].$group._id.slice(1);
      const counts = new Map();
      for (const d of matched) counts.set(str(d[field]), (counts.get(str(d[field])) ?? 0) + 1);
      return [...counts].map(([_id, n]) => ({ _id, n }));
    },
    updateMany: async (filter, update) => {
      let n = 0;
      for (const d of docs) if (matches(d, filter)) { Object.assign(d, update.$set); n += 1; }
      return { modifiedCount: n };
    },
    deleteMany: async (filter) => {
      let n = 0;
      for (let i = docs.length - 1; i >= 0; i -= 1) if (matches(docs[i], filter)) { docs.splice(i, 1); n += 1; }
      return { deletedCount: n };
    },
  };
};

// ---- a small catalog used by several tests ----
export const DAY = 24 * 60 * 60 * 1000;
export const NOW = new Date("2026-12-01T12:00:00Z");
export const past = new Date(NOW.getTime() - 10 * DAY);
export const future = new Date(NOW.getTime() + 10 * DAY);

export const makeCatalog = () => {
  // Series A: 2 published seasons (S1: E1, E2, E4 [gap]; S2: E1). Series B: 16+ show. Series C: unpublished.
  const series = [
    { _id: "sA", title: "Alpha", isPublished: true, maturityRating: "13+", poster: "p", backdrop: "b" },
    { _id: "sB", title: "Beta", isPublished: true, maturityRating: "16+", poster: "p", backdrop: "b" },
    { _id: "sC", title: "Gamma", isPublished: false, maturityRating: "All", poster: "p", backdrop: "b" },
  ];
  const seasons = [
    { _id: "sA1", series: "sA", seasonNumber: 1, isPublished: true, releaseDate: null },
    { _id: "sA2", series: "sA", seasonNumber: 2, isPublished: true, releaseDate: past },
    { _id: "sA3", series: "sA", seasonNumber: 3, isPublished: false, releaseDate: null }, // draft season
    { _id: "sB1", series: "sB", seasonNumber: 1, isPublished: true, releaseDate: null },
    { _id: "sC1", series: "sC", seasonNumber: 1, isPublished: true, releaseDate: null },
  ];
  const ep = (id, series, season, seasonNumber, episodeNumber, extra = {}) => ({
    _id: id, series, season, seasonNumber, episodeNumber, title: `E${seasonNumber}.${episodeNumber}`, thumbnail: "t",
    durationSec: 1000, videoUrl: "/uploads/videos/video-x.mp4", isPublished: true, releaseDate: null, ...extra,
  });
  const episodes = [
    ep("a11", "sA", "sA1", 1, 1),
    ep("a12", "sA", "sA1", 1, 2),
    ep("a14", "sA", "sA1", 1, 4), // numbering gap: E3 does not exist
    ep("a21", "sA", "sA2", 2, 1),
    ep("a31", "sA", "sA3", 3, 1), // belongs to the draft season
    ep("b11", "sB", "sB1", 1, 1),
    ep("c11", "sC", "sC1", 1, 1),
  ];
  return { series, seasons, episodes };
};

export const catalogModels = (extra = {}) => {
  const { series, seasons, episodes } = makeCatalog();
  return {
    Series: fakeModel(series),
    Season: fakeModel(seasons),
    Episode: fakeModel(episodes),
    ...extra,
  };
};
