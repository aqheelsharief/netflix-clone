import test from "node:test";
import assert from "node:assert/strict";
import {
  similarityScore, popularityScore, qualityScore, feedbackScore, titleSimilarity,
  blendScores, rankCandidates, diversify,
} from "../services/recommendation/scoring.js";

// Every expected number below was calculated by hand (the working is in the comments).
const NOW = new Date("2026-11-25T00:00:00Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000);
const near = (a, b, eps = 1e-5) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);
const W = { ai: 0.35, sim: 0.3, pop: 0.15, fb: 0.2 };

const taste = {
  genreAffinity: new Map([["sci-fi", 1], ["drama", 0.5], ["horror", -0.5]]),
  castAffinity: new Map([["ann", 1], ["bob", 0.5]]),
  languageAffinity: new Map([["english", 1], ["hindi", 0.5]]),
};
const emptyTaste = { genreAffinity: new Map(), castAffinity: new Map(), languageAffinity: new Map() };
const profile = { language: "English" };

test("S: genres, cast and language all matching", () => {
  const movie = { genres: ["Sci-Fi", "Drama"], cast: ["Ann", "Bob", "Nobody"], language: "English" };
  // G = cos({sci-fi:1,drama:1},{sci-fi:1,drama:.5}) = 1.5 / (1.41421 * 1.11803) = 0.948683
  // C = (1 + 0.5) / 2 = 0.75      L = 0.6*1 + 0.4*1 = 1.0
  // S = 0.7*0.948683 + 0.2*0.75 + 0.1*1.0 = 0.914078
  near(similarityScore(movie, taste, profile), 0.914078);
});

test("S: a disliked genre costs a mild penalty; other language scores less", () => {
  const movie = { genres: ["Sci-Fi", "Horror"], cast: [], language: "Hindi" };
  // cos({sci-fi:1,horror:1},{sci-fi:1,drama:.5}) = 1 / (1.41421 * 1.11803) = 0.632456
  // penalty = 0.5 * mean(0, -0.5) = -0.125  -> G = 0.507456
  // L = 0.6*0 + 0.4*0.5 = 0.2        S = 0.7*0.507456 + 0 + 0.1*0.2 = 0.375219
  near(similarityScore(movie, taste, profile), 0.375219);
});

test("S: no genres, no taste, bad data never give NaN or leave 0..1", () => {
  assert.equal(similarityScore({}, emptyTaste, profile), 0);
  const s = similarityScore({ genres: ["x"], cast: null, language: null }, taste, null);
  assert.ok(s >= 0 && s <= 1 && !Number.isNaN(s));
  // empty taste: only the profile-language part of L is left = 0.1 * 0.6
  near(similarityScore({ genres: ["x"], language: "English" }, emptyTaste, profile), 0.06);
});

test("Q: match 0, 1, 100, missing and out-of-range", () => {
  assert.equal(qualityScore(0), 0.5);
  assert.equal(qualityScore(1), 0.01);
  assert.equal(qualityScore(100), 1);
  assert.equal(qualityScore(96), 0.96);
  for (const bad of [undefined, null, 101, -5, NaN, "96"]) assert.equal(qualityScore(bad), 0.5);
});

test("P: hand-computed fixtures", () => {
  // views = max -> V=1 ; match 80 -> Q=0.8 ; top10 -> T=1 ; new release -> R=1
  // P = 0.45 + 0.2*0.8 + 0.15 + 0.2 = 0.96
  near(popularityScore({ views: 1000, match: 80, isTop10: true, isNewRelease: true }, { maxViews: 1000, now: NOW }), 0.96);
  // no views, no match (0.5), released exactly 180 days ago -> R=0.5 ; P = 0.2*0.5 + 0.2*0.5 = 0.2
  near(popularityScore({ views: 0, releaseDate: daysAgo(180) }, { maxViews: 1000, now: NOW }), 0.2);
  // createdAt is the fallback date: 360 days -> R=0.25 ; P = 0.1 + 0.05 = 0.15
  near(popularityScore({ views: 0, createdAt: daysAgo(360) }, { maxViews: 1000, now: NOW }), 0.15);
  // no date at all -> R=0 ; P = 0.1
  near(popularityScore({ views: 0 }, { maxViews: 1000, now: NOW }), 0.1);
  // V is log scaled and 0 when the catalog has no views at all
  near(popularityScore({ views: 100 }, { maxViews: 1000, now: NOW }), 0.45 * (Math.log(101) / Math.log(1001)) + 0.1);
  near(popularityScore({ views: 5 }, { maxViews: 0, now: NOW }), 0.1);
  // a new release ignores its date
  near(popularityScore({ views: 0, isNewRelease: true, releaseDate: daysAgo(2000) }, { maxViews: 10, now: NOW }), 0.1 + 0.2);
});

test("titleSimilarity: 0.7 genres + 0.3 cast", () => {
  const a = { genres: ["a", "c"], cast: ["x", "z"] };
  const b = { genres: ["a", "b"], cast: ["x", "y"] };
  // jaccard {a,c}/{a,b} = 1/3 ; overlap of a's cast in b's = 1/2 -> 0.7/3 + 0.15 = 0.383333
  near(titleSimilarity(a, b), 0.383333);
});

test("F: neutral, liked, disliked, both, decay, self, clamps", () => {
  const cand = { _id: "c", genres: ["a", "c"], cast: ["x", "z"] };
  const likedMovie = { _id: "l", genres: ["a", "b"], cast: ["x", "y"] }; // sim 0.383333
  const twin = { _id: "d", genres: ["a", "c"], cast: ["x", "z"] }; // sim 1.0
  const f = (fb) => feedbackScore(cand, fb, { now: NOW, halfLifeDays: 30 });

  assert.equal(f({}), 0.5); // no feedback at all: neutral for every title
  near(f({ liked: [{ movie: likedMovie, at: NOW }] }), (0.383333 + 1) / 2); // 0.691667
  near(f({ disliked: [{ movie: likedMovie, at: NOW }] }), (-0.6 * 0.383333 + 1) / 2); // 0.385
  near(f({ liked: [{ movie: likedMovie, at: NOW }], disliked: [{ movie: twin, at: NOW }] }), (0.383333 - 0.6 + 1) / 2); // 0.391667
  near(f({ liked: [{ movie: likedMovie, at: daysAgo(30) }] }), (0.383333 / 2 + 1) / 2); // half-life: 0.595833
  // a title is never "similar to itself"
  assert.equal(f({ liked: [{ movie: cand, at: NOW }] }), 0.5);
  // clamps: strongest like = 1.0 ; strongest dislike = 0.2
  near(f({ liked: [{ movie: twin, at: NOW }] }), 1);
  near(f({ disliked: [{ movie: twin, at: NOW }] }), 0.2);
});

test("blend: weighted average; AI off removes its weight from numerator AND denominator", () => {
  const parts = { A: 1, S: 0.5, P: 0.5, F: 0.5 };
  // 0.35 + 0.15 + 0.075 + 0.1 = 0.675
  near(blendScores(parts, W, { aiActive: true }), 0.675);
  // (0.15 + 0.075 + 0.1) / 0.65 = 0.5   (A is ignored even though it is 1)
  near(blendScores(parts, W, { aiActive: false }), 0.5);
  assert.equal(blendScores(parts, { ai: 0, sim: 0, pop: 0, fb: 0 }, { aiActive: true }), 0);
  near(blendScores({ A: 1, S: 1, P: 1, F: 1 }, W, { aiActive: true }), 1);
});

// ---------- rankCandidates ----------
const cand = (id, over = {}) => ({
  _id: id, title: `T${id}`, genres: ["g"], cast: [], language: "English",
  views: 1000, match: 80, isTop10: true, isNewRelease: true, ...over, // P = 0.96 unless changed
});

test("cold start: score = 0.7*P + 0.3*languageMatch, no AI, order by that", () => {
  const candidates = [
    cand("c3", { views: 0, match: 0, isTop10: false, isNewRelease: false, releaseDate: daysAgo(180) }), // P = 0.2
    cand("c2", { language: "Hindi" }),
    cand("c1"),
  ];
  const ranked = rankCandidates({ candidates, taste: emptyTaste, profile, weights: W, now: NOW, coldStart: true });
  assert.deepEqual(ranked.map((r) => r.movie._id), ["c1", "c2", "c3"]);
  near(ranked[0].score, 0.7 * 0.96 + 0.3); // 0.972
  near(ranked[1].score, 0.7 * 0.96); // 0.672
  near(ranked[2].score, 0.7 * 0.2 + 0.3); // 0.44
  assert.deepEqual(ranked.map((r) => r.matchPct), [97, 67, 44]);
});

test("heuristic (AI off) and AI blend with hand-computed scores", () => {
  const candidates = [cand("c1"), cand("c2"), cand("c3", { views: 0, match: 0, isTop10: false, isNewRelease: false })];
  // each title: S = 0.1*0.6 = 0.06 (empty taste, English), F = 0.5 ; c1, c2: P = 0.96
  const heuristic = rankCandidates({ candidates, taste: emptyTaste, profile, weights: W, now: NOW, aiActive: false });
  // (0.3*0.06 + 0.15*0.96 + 0.2*0.5) / 0.65 = 0.262 / 0.65 = 0.403077
  near(heuristic.find((r) => r.movie._id === "c1").score, 0.403077);

  const aiScores = new Map([["c2", { score: 100, reason: "Fits your taste" }], ["c1", { score: 0 }]]);
  const withAi = rankCandidates({ candidates, taste: emptyTaste, profile, weights: W, now: NOW, aiActive: true, aiScores });
  assert.equal(withAi[0].movie._id, "c2");
  // 0.35*1 + 0.3*0.06 + 0.15*0.96 + 0.2*0.5 = 0.612
  near(withAi[0].score, 0.612);
  assert.equal(withAi[0].reason, "Fits your taste");
  // c1 was ranked 0 and c3 was not ranked at all: both get A = 0
  assert.equal(withAi.find((r) => r.movie._id === "c3").parts.A, 0);
  assert.equal(withAi.find((r) => r.movie._id === "c1").reason, undefined);
});

test("AI scores are clamped to 0..100 and accepted as plain numbers", () => {
  const candidates = [cand("c1")];
  const high = rankCandidates({ candidates, taste: emptyTaste, profile, weights: W, now: NOW, aiActive: true, aiScores: new Map([["c1", 500]]) });
  assert.equal(high[0].parts.A, 1);
  const low = rankCandidates({ candidates, taste: emptyTaste, profile, weights: W, now: NOW, aiActive: true, aiScores: new Map([["c1", -20]]) });
  assert.equal(low[0].parts.A, 0);
});

test("matchPct is clamped to 1..99", () => {
  const perfect = cand("p", { match: 100 }); // P = 0.45 + 0.2 + 0.15 + 0.2 = 1.0 -> cold score 0.7 + 0.3 = 1.0
  const worst = cand("w", { language: "Hindi", views: 0, match: 1, isTop10: false, isNewRelease: false }); // P = 0.002
  const ranked = rankCandidates({ candidates: [worst, perfect], taste: emptyTaste, profile, weights: W, now: NOW, coldStart: true });
  assert.equal(ranked[0].matchPct, 99);
  assert.equal(ranked[1].matchPct, 1);
});

test("deterministic: ranking twice and shuffling the input give the identical order; ties break by _id", () => {
  // five identical titles except the id: every component ties, so the order is purely _id ascending
  const ids = ["d", "b", "e", "a", "c"];
  const make = (order) => order.map((id) => cand(id));
  const args = { taste: emptyTaste, profile, weights: W, now: NOW, aiActive: false };
  const first = rankCandidates({ candidates: make(ids), ...args }).map((r) => r.movie._id);
  assert.deepEqual(first, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(rankCandidates({ candidates: make(ids), ...args }).map((r) => r.movie._id), first);
  for (const shuffled of [["a", "b", "c", "d", "e"], ["e", "d", "c", "b", "a"], ["c", "e", "a", "d", "b"]]) {
    assert.deepEqual(rankCandidates({ candidates: make(shuffled), ...args }).map((r) => r.movie._id), first);
  }
});

test("tie-break order is score, then popularity, then _id", () => {
  // Only the similarity weight counts, and both titles have the same S, so their SCORES tie exactly.
  // Popularity differs (P 0.96 vs a title with no views), so P decides, even though "a" < "z" by id.
  const onlySim = { ai: 0, sim: 1, pop: 0, fb: 0 };
  const popular = cand("z"); // P = 0.96
  const quiet = cand("a", { views: 0, match: 0, isTop10: false, isNewRelease: false }); // P = 0.1
  const args = { taste: emptyTaste, profile, weights: onlySim, now: NOW, aiActive: false };
  const ranked = rankCandidates({ candidates: [quiet, popular], ...args });
  assert.equal(ranked[0].score, ranked[1].score);
  assert.deepEqual(ranked.map((r) => r.movie._id), ["z", "a"]);
  // same score AND same P: _id ascending
  const equal = rankCandidates({ candidates: [cand("z"), cand("a")], ...args });
  assert.deepEqual(equal.map((r) => r.movie._id), ["a", "z"]);
});

test("diversify: genre repeats are pushed down, scores unchanged, rest untouched", () => {
  const item = (id, score, genres) => ({ movie: { _id: id, genres }, score });
  const ranked = [item("1", 0.9, ["a"]), item("2", 0.89, ["a"]), item("3", 0.88, ["a"]), item("4", 0.87, ["b"]), item("tail", 0.1, ["a"])];
  // pick 1 (0.9). then 2: 0.89 - 0.08 = 0.81 ; 3: 0.80 ; 4: 0.87 -> pick 4. then 2: 0.81 -> pick 2, then 3.
  const out = diversify(ranked, { top: 4 });
  assert.deepEqual(out.map((r) => r.movie._id), ["1", "4", "2", "3", "tail"]);
  assert.equal(out[1].score, 0.87);
  assert.deepEqual(diversify([], { top: 4 }), []);
});
