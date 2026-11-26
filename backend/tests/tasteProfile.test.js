import test from "node:test";
import assert from "node:assert/strict";
import { buildTasteProfile, baseWeight, decayFactor, feedbackTitles, pickSeeds } from "../services/recommendation/tasteProfile.js";

const NOW = new Date("2026-11-25T00:00:00Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

// One-genre titles: the genre weight of such a title is exactly its (clamped) total, so the genre
// affinity is directly "base weight / max positive weight". That makes every table row checkable.
const movie = (id, genre, extra = {}) => ({ _id: id, title: `T${id}`, genres: [genre], cast: [], language: "English", ...extra });
const anchor = { movie: movie("Y", "y"), kind: "completed", at: NOW }; // weight 3.0, the max positive
const build = (interactions, opts = {}) => buildTasteProfile({ interactions, now: NOW, halfLifeDays: 30, ...opts });

test("base weights table", () => {
  assert.equal(baseWeight({ kind: "completed" }), 3.0);
  assert.equal(baseWeight({ kind: "watchlist" }), 2.0);
  assert.equal(baseWeight({ kind: "more_like_this" }), 4.0);
  assert.equal(baseWeight({ kind: "already_watched" }), 1.0);
  assert.equal(baseWeight({ kind: "not_interested" }), -3.0);
  near(baseWeight({ kind: "in_progress", percent: 50 }), 1.75);
  near(baseWeight({ kind: "in_progress", percent: 100 }), 2.5);
  near(baseWeight({ kind: "in_progress", percent: 10 }), 1.15);
  assert.equal(baseWeight({ kind: "in_progress", percent: 9 }), 0); // a sample, not a signal
  assert.equal(baseWeight({ kind: "mystery" }), 0);
});

test("each kind lands in the affinity as base / 3.0 (anchor = completed now)", () => {
  const cases = [
    ["watchlist", {}, 2 / 3],
    ["already_watched", {}, 1 / 3],
    ["in_progress", { percent: 50 }, 1.75 / 3],
    ["in_progress", { percent: 10 }, 1.15 / 3],
    ["not_interested", {}, -0.5], // -3/3 = -1, floored at -0.5
  ];
  for (const [kind, extra, expected] of cases) {
    const taste = build([anchor, { movie: movie("X", "x"), kind, at: NOW, ...extra }]);
    near(taste.genreAffinity.get("x"), expected);
    near(taste.genreAffinity.get("y"), 1);
  }
  // A 9 percent sample leaves no trace at all.
  const sample = build([anchor, { movie: movie("X", "x"), kind: "in_progress", percent: 9, at: NOW }]);
  assert.equal(sample.genreAffinity.has("x"), false);
});

test("more_like_this is the strongest: 4.0 beats a completed 3.0", () => {
  const taste = build([anchor, { movie: movie("X", "x"), kind: "more_like_this", at: NOW }]);
  near(taste.genreAffinity.get("x"), 1);
  near(taste.genreAffinity.get("y"), 3 / 4);
});

test("recency decay: 0, 30 and 90 days", () => {
  for (const [days, factor] of [[0, 1], [30, 0.5], [90, 0.125]]) {
    near(decayFactor(daysAgo(days), NOW, 30), factor);
    const taste = build([anchor, { movie: movie("X", "x"), kind: "completed", at: daysAgo(days) }]);
    near(taste.genreAffinity.get("x"), factor); // 3*factor / 3
  }
  near(decayFactor(new Date(NOW.getTime() + 5 * 86400000), NOW, 30), 1); // future dates: age is never negative
});

test("per-title clamp: a title's total is capped at +6 (and floored at -3)", () => {
  // X: completed 3 + more_like_this 4 + watchlist 2 = 9 -> clamped to 6. Y completed = 3.
  const taste = build([
    { movie: movie("X", "x"), kind: "completed", at: NOW },
    { movie: movie("X", "x"), kind: "more_like_this", at: NOW },
    { movie: movie("X", "x"), kind: "watchlist", at: NOW },
    anchor,
  ]);
  near(taste.genreAffinity.get("x"), 1);
  near(taste.genreAffinity.get("y"), 3 / 6); // would be 3/9 without the clamp
});

test("genres spread by 1/sqrt(n)", () => {
  const two = { _id: "A", title: "A", genres: ["a", "b"], cast: [], language: "English" };
  const taste = build([{ movie: two, kind: "completed", at: NOW }, { movie: movie("C", "c"), kind: "completed", at: NOW }]);
  near(taste.genreAffinity.get("a"), 3 / Math.sqrt(2) / 3); // 0.70710678
  near(taste.genreAffinity.get("b"), 3 / Math.sqrt(2) / 3);
  near(taste.genreAffinity.get("c"), 1);
});

// Note: affinities are normalized per dimension, so the 0.6 factor cancels out of the final cast
// affinity (it only matters relative to other dimensions, which are never compared). The test pins
// the ratios, the first-5 rule and the name normalization.
test("cast: only the first 5 names count, names are normalized, weights follow the title weights", () => {
  const a = movie("A", "g", { cast: ["Ann", "B", "C", "D", "E", "Sixth"] });
  const b = movie("B", "g", { cast: [" ann "] });
  // cast weights: ann = 0.6*3 (A completed) + 0.6*2 (B watchlist) = 3.0 ; b..e = 0.6*3 = 1.8
  const taste = build([{ movie: a, kind: "completed", at: NOW }, { movie: b, kind: "watchlist", at: NOW }]);
  near(taste.castAffinity.get("ann"), 1);
  near(taste.castAffinity.get("b"), 1.8 / 3.0);
  assert.equal(taste.castAffinity.has("sixth"), false);
});

test("language weights use the full title weight", () => {
  const hi = movie("H", "h", { language: "Hindi" });
  const taste = build([anchor, { movie: hi, kind: "watchlist", at: NOW }]);
  near(taste.languageAffinity.get("english"), 1);
  near(taste.languageAffinity.get("hindi"), 2 / 3);
});

test("only dislikes: nothing is positive, everything is <= 0 and floored at -0.5", () => {
  const taste = build([{ movie: movie("X", "x"), kind: "not_interested", at: NOW }]);
  near(taste.genreAffinity.get("x"), -0.5);
  for (const value of taste.genreAffinity.values()) assert.ok(value <= 0);
});

test("one dislike does not wipe out a genre that is strongly liked", () => {
  const taste = build([
    { movie: movie("A", "x"), kind: "completed", at: NOW },
    { movie: movie("B", "x"), kind: "completed", at: NOW },
    { movie: movie("C", "x"), kind: "not_interested", at: NOW },
  ]);
  assert.ok(taste.genreAffinity.get("x") > 0); // 6 + (-3) = 3 -> still positive
});

test("coldStart: undecayed positive base weight below 3.0", () => {
  const cold = (list) => build(list).coldStart;
  assert.equal(cold([]), true);
  assert.equal(cold([{ movie: movie("A", "a"), kind: "watchlist", at: NOW }]), true); // 2.0
  assert.equal(cold([{ movie: movie("A", "a"), kind: "in_progress", percent: 9, at: NOW }]), true); // no signal
  assert.equal(cold([{ movie: movie("A", "a"), kind: "not_interested", at: NOW }]), true); // dislikes add nothing
  assert.equal(cold([{ movie: movie("A", "a"), kind: "watchlist", at: NOW }, { movie: movie("B", "b"), kind: "already_watched", at: NOW }]), false); // 3.0
  assert.equal(cold([{ movie: movie("A", "a"), kind: "completed", at: NOW }]), false);
  // "undecayed": an old completed title still counts, so the profile is not "cold" just because it is old
  assert.equal(cold([{ movie: movie("A", "a"), kind: "completed", at: daysAgo(400) }]), false);
});

test("likedTitles: More Like This first (newest first), then the top 5 completed by weight; no duplicates", () => {
  const completed = [1, 2, 3, 4, 5, 6].map((n) => ({ movie: movie(`C${n}`, "c"), kind: "completed", at: daysAgo(n * 10) }));
  const liked = [
    { movie: movie("L1", "l"), kind: "more_like_this", at: daysAgo(5) },
    { movie: movie("L2", "l"), kind: "more_like_this", at: daysAgo(1) },
    { movie: movie("C1", "c"), kind: "more_like_this", at: daysAgo(2) }, // also completed: appears once
  ];
  const taste = build([...completed, ...liked]);
  const ids = taste.likedTitles.map((m) => m._id);
  assert.deepEqual(ids.slice(0, 3), ["L2", "C1", "L1"]);
  assert.deepEqual(ids.slice(3), ["C2", "C3", "C4", "C5"]); // newest = highest weight; C6 is the 6th, dropped
  assert.equal(new Set(ids).size, ids.length);
});

test("recentTitles: last 8 distinct titles, newest first, dislikes excluded", () => {
  const list = [];
  for (let n = 1; n <= 10; n++) list.push({ movie: movie(`M${n}`, "g"), kind: "completed", at: daysAgo(n) });
  list.push({ movie: movie("D", "d"), kind: "not_interested", at: NOW });
  const taste = build(list);
  assert.deepEqual(taste.recentTitles.map((m) => m._id), ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"]);
});

test("movies without an _id and unknown kinds are ignored, interactionCount counts real signals", () => {
  const taste = build([{ movie: {}, kind: "completed", at: NOW }, { movie: movie("A", "a"), kind: "mystery", at: NOW }, anchor]);
  assert.equal(taste.interactionCount, 1);
});

test("feedbackTitles splits likes and dislikes", () => {
  const items = [
    { movie: movie("A", "a"), kind: "more_like_this", at: NOW },
    { movie: movie("B", "b"), kind: "not_interested", at: NOW },
    { movie: movie("C", "c"), kind: "completed", at: NOW },
  ];
  const { liked, disliked } = feedbackTitles(items);
  assert.deepEqual(liked.map((x) => x.movie._id), ["A"]);
  assert.deepEqual(disliked.map((x) => x.movie._id), ["B"]);
});

test("pickSeeds: latest completed or 50%+ title; liked seed differs from it", () => {
  const items = [
    { movie: movie("OLD", "a"), kind: "completed", at: daysAgo(20) },
    { movie: movie("HALF", "a"), kind: "in_progress", percent: 50, at: daysAgo(3) },
    { movie: movie("LOW", "a"), kind: "in_progress", percent: 30, at: daysAgo(1) }, // under 50: not a seed
    { movie: movie("L1", "l"), kind: "more_like_this", at: daysAgo(2) },
  ];
  const seeds = pickSeeds(items);
  assert.equal(seeds.watched._id, "HALF");
  assert.equal(seeds.liked._id, "L1");

  // the latest liked title IS the watched seed -> take the next liked one
  const same = pickSeeds([
    { movie: movie("S", "a"), kind: "completed", at: daysAgo(1) },
    { movie: movie("S", "a"), kind: "more_like_this", at: daysAgo(1) },
    { movie: movie("L0", "l"), kind: "more_like_this", at: daysAgo(9) },
  ]);
  assert.equal(same.watched._id, "S");
  assert.equal(same.liked._id, "L0");
  assert.deepEqual(pickSeeds([]), { watched: null, liked: null });
});

test("deterministic: same input twice, and shuffled input, give the same maps", () => {
  const list = [anchor, { movie: movie("X", "x"), kind: "watchlist", at: daysAgo(3) }, { movie: movie("Z", "z"), kind: "more_like_this", at: daysAgo(1) }];
  const a = build(list);
  const b = build([...list].reverse());
  assert.deepEqual([...a.genreAffinity].sort(), [...b.genreAffinity].sort());
  assert.deepEqual(a.likedTitles.map((m) => m._id), b.likedTitles.map((m) => m._id));
});
