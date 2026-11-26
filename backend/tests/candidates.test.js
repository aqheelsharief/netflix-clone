import test from "node:test";
import assert from "node:assert/strict";
import { buildExclusionSet, fetchMovieCandidates, fetchCandidates, candidateSources, contentKey } from "../services/recommendation/candidates.js";
import { allowedRatings } from "../utils/maturity.js";

test("exclusion set covers watchlist, completed, in-progress, not-interested, already-watched", () => {
  const set = buildExclusionSet({
    watchlistIds: ["w1"],
    completedIds: ["c1"],
    inProgressIds: ["p1"], // counts even when the user hid it from Continue Watching
    notInterestedIds: ["n1"],
    watchedIds: ["a1"],
  });
  for (const id of ["w1", "c1", "p1", "n1", "a1"]) assert.equal(set.has(contentKey("movie", id)), true, id);
  assert.equal(set.size, 5);
  assert.equal(set.has("movie:other"), false);
});

test("exclusion keys are (contentType, id) pairs, ids can be ObjectId-like, duplicates collapse, empty input is fine", () => {
  const objectIdLike = { toString: () => "abc" };
  const set = buildExclusionSet({ watchlistIds: [objectIdLike, "abc"], completedIds: ["abc"] });
  assert.deepEqual([...set], ["movie:abc"]);
  assert.equal(buildExclusionSet().size, 0);
  assert.equal(buildExclusionSet({}).size, 0);
});

// Minimal stand-in for Movie.find(...).select().sort().limit().lean() that really applies the filter.
const fakeMovieModel = (catalog) => {
  const calls = [];
  return {
    calls,
    find(filter) {
      const call = { filter };
      calls.push(call);
      let rows = catalog.filter(
        (m) =>
          m.isPublished === filter.isPublished &&
          filter.maturityRating.$in.includes(m.maturityRating) &&
          !filter._id.$nin.includes(String(m._id)),
      );
      const chain = {
        select(fields) { call.select = fields; return chain; },
        sort(spec) { call.sort = spec; rows = [...rows].sort((a, b) => b.views - a.views || (String(a._id) < String(b._id) ? -1 : 1)); return chain; },
        limit(n) { call.limit = n; rows = rows.slice(0, n); return chain; },
        lean: async () => rows,
      };
      return chain;
    },
  };
};

// Mixed catalog: every rating, one untagged, one with a junk rating, one unpublished.
const catalog = [
  { _id: "m-all", maturityRating: "All", views: 5, isPublished: true },
  { _id: "m-7", maturityRating: "7+", views: 9, isPublished: true },
  { _id: "m-13", maturityRating: "13+", views: 8, isPublished: true },
  { _id: "m-16", maturityRating: "16+", views: 7, isPublished: true },
  { _id: "m-18", maturityRating: "18+", views: 99, isPublished: true },
  { _id: "m-none", maturityRating: undefined, views: 50, isPublished: true },
  { _id: "m-junk", maturityRating: "R", views: 50, isPublished: true },
  { _id: "m-draft", maturityRating: "All", views: 100, isPublished: false },
];
const kids = { isKids: true, maturityLevel: "7+" };
const kidsHighLevel = { isKids: true, maturityLevel: "All" };
const teen = { isKids: false, maturityLevel: "13+" };
const adult = { isKids: false, maturityLevel: "All" };

test("Kids safety layer 1: the query uses allowedRatings(profile), never isKids alone", async () => {
  const model = fakeMovieModel(catalog);
  await fetchMovieCandidates(model, teen, new Set(), { cap: 50 });
  assert.deepEqual(model.calls[0].filter.maturityRating.$in, allowedRatings(teen));
  assert.deepEqual(model.calls[0].filter.maturityRating.$in, ["All", "7+", "13+"]);
  assert.equal(model.calls[0].filter.isPublished, true);
});

test("Kids get only All and 7+; untagged, junk and unpublished titles never come back", async () => {
  for (const profile of [kids, kidsHighLevel]) {
    const rows = await fetchMovieCandidates(fakeMovieModel(catalog), profile, new Set(), { cap: 50 });
    assert.deepEqual(rows.map((m) => m._id), ["m-7", "m-all"]);
  }
});

test("a 13+ profile never sees 16+ or 18+; level All sees every real rating but never unpublished", async () => {
  const teenRows = await fetchMovieCandidates(fakeMovieModel(catalog), teen, new Set(), { cap: 50 });
  assert.deepEqual(teenRows.map((m) => m._id), ["m-7", "m-13", "m-all"]);
  const adultRows = await fetchMovieCandidates(fakeMovieModel(catalog), adult, new Set(), { cap: 50 });
  assert.deepEqual(adultRows.map((m) => m._id), ["m-18", "m-7", "m-13", "m-16", "m-all"]);
  assert.equal(adultRows.some((m) => m._id === "m-draft"), false);
});

test("exclusions go into $nin as plain ids; excluded titles do not come back", async () => {
  const model = fakeMovieModel(catalog);
  const exclusion = buildExclusionSet({ watchlistIds: ["m-7"], notInterestedIds: ["m-all"] });
  const rows = await fetchMovieCandidates(model, kids, exclusion, { cap: 50 });
  assert.deepEqual(model.calls[0].filter._id.$nin.sort(), ["m-7", "m-all"]);
  assert.deepEqual(rows, []);
});

test("one query, sorted by views BEFORE the cap, cap respected, videoUrl never selected", async () => {
  const model = fakeMovieModel(catalog);
  const rows = await fetchMovieCandidates(model, adult, new Set(), { cap: 2 });
  assert.equal(model.calls.length, 1);
  assert.deepEqual(model.calls[0].sort, { views: -1, _id: 1 });
  assert.equal(model.calls[0].limit, 2);
  assert.deepEqual(rows.map((m) => m._id), ["m-18", "m-7"]); // the two most viewed allowed titles
  assert.equal(/videoUrl/.test(model.calls[0].select), false);
  for (const field of ["genres", "cast", "language", "maturityRating", "views", "match", "releaseDate"]) {
    assert.ok(model.calls[0].select.split(" ").includes(field), field);
  }
});

test("source registry: movie only, same function", () => {
  assert.deepEqual(Object.keys(candidateSources), ["movie"]);
  assert.equal(candidateSources.movie, fetchMovieCandidates);
  assert.equal(fetchCandidates, fetchMovieCandidates);
});
