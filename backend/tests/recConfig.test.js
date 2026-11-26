import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWeights, recConfig, DEFAULT_WEIGHTS } from "../config/recommendation.js";

const sum = (w) => w.ai + w.sim + w.pop + w.fb;

test("normalizeWeights: defaults already sum to 1", () => {
  assert.deepEqual(normalizeWeights(DEFAULT_WEIGHTS), DEFAULT_WEIGHTS);
});

test("normalizeWeights: divides by the sum", () => {
  const w = normalizeWeights({ ai: 2, sim: 2, pop: 2, fb: 2 });
  assert.deepEqual(w, { ai: 0.25, sim: 0.25, pop: 0.25, fb: 0.25 });
  assert.ok(Math.abs(sum(normalizeWeights({ ai: 1, sim: 2, pop: 3, fb: 4 })) - 1) < 1e-12);
});

test("normalizeWeights: negative, NaN, Infinity, missing or all-zero -> defaults", () => {
  for (const bad of [
    { ai: -1, sim: 1, pop: 1, fb: 1 },
    { ai: NaN, sim: 1, pop: 1, fb: 1 },
    { ai: Infinity, sim: 1, pop: 1, fb: 1 },
    { ai: 1, sim: 1, pop: 1 },
    { ai: 0, sim: 0, pop: 0, fb: 0 },
    undefined,
  ]) {
    assert.deepEqual(normalizeWeights(bad), DEFAULT_WEIGHTS);
  }
});

test("normalizeWeights: a single zero weight is allowed (e.g. AI off by config)", () => {
  const w = normalizeWeights({ ai: 0, sim: 1, pop: 1, fb: 2 });
  assert.equal(w.ai, 0);
  assert.ok(Math.abs(sum(w) - 1) < 1e-12);
});

test("recConfig: defaults, and env overrides", () => {
  const cfg = recConfig();
  assert.equal(cfg.aiCandidates, 40);
  assert.equal(cfg.candidateCap, 300);
  assert.equal(cfg.cacheTtlMs, 600_000);
  assert.equal(cfg.groq.timeoutMs, 6000);
  assert.equal(cfg.groq.cooldownMs, 60_000);
  assert.ok(Math.abs(sum(cfg.weights) - 1) < 1e-12);

  process.env.REC_AI_CANDIDATES = "25";
  process.env.REC_WEIGHT_AI = "0";
  try {
    const changed = recConfig();
    assert.equal(changed.aiCandidates, 25);
    assert.equal(changed.weights.ai, 0);
  } finally {
    delete process.env.REC_AI_CANDIDATES;
    delete process.env.REC_WEIGHT_AI;
  }
});
