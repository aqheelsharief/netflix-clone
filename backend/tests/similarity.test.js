import test from "node:test";
import assert from "node:assert/strict";
import { norm, clamp, cosine, jaccard, overlap } from "../utils/similarity.js";

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

test("norm: case, whitespace, null", () => {
  assert.equal(norm("  Sci-Fi "), "sci-fi");
  assert.equal(norm(null), "");
  assert.equal(norm(undefined), "");
  assert.equal(norm(42), "42");
});

test("clamp: inside, below, above", () => {
  assert.equal(clamp(0.5, 0, 1), 0.5);
  assert.equal(clamp(-3, -0.5, 1), -0.5);
  assert.equal(clamp(9, 0, 1), 1);
});

test("cosine: identical, disjoint, partial, empty", () => {
  const a = new Map([["x", 1], ["y", 1]]);
  near(cosine(a, new Map(a)), 1);
  assert.equal(cosine(a, new Map([["z", 1]])), 0);
  // (1*1) / (sqrt(2) * 1) = 0.70710678
  near(cosine(a, new Map([["x", 1]])), 1 / Math.sqrt(2));
  assert.equal(cosine(new Map(), a), 0);
  assert.equal(cosine(a, new Map()), 0);
  assert.equal(cosine(new Map([["x", 0]]), a), 0);
});

test("jaccard: identical, disjoint, partial, empty, normalization", () => {
  assert.equal(jaccard(["a", "b"], ["b", "a"]), 1);
  assert.equal(jaccard(["a"], ["b"]), 0);
  near(jaccard(["A", "b"], [" a ", "c"]), 1 / 3);
  assert.equal(jaccard([], []), 0);
  assert.equal(jaccard(["a"], []), 0);
  assert.equal(jaccard(["a", "a", "A"], ["a"]), 1); // duplicates collapse
});

test("overlap: share of A found in B (not symmetric)", () => {
  assert.equal(overlap(["a", "b"], ["a"]), 0.5);
  assert.equal(overlap(["a"], ["a", "b"]), 1);
  assert.equal(overlap([], ["a"]), 0);
  assert.equal(overlap(["a"], []), 0);
  assert.equal(overlap(["x"], ["y"]), 0);
});
