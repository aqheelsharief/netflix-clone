import { env } from "./env.js";

export const DEFAULT_WEIGHTS = Object.freeze({ ai: 0.35, sim: 0.3, pop: 0.15, fb: 0.2 });

const KEYS = ["ai", "sim", "pop", "fb"];

// Weights from the environment -> weights that sum to exactly 1.
// Any negative / non-finite value, or a total of 0, falls back to the defaults.
export const normalizeWeights = (raw = {}) => {
  const values = KEYS.map((key) => raw[key]);
  const valid = values.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  const base = valid ? raw : DEFAULT_WEIGHTS;
  let sum = KEYS.reduce((total, key) => total + base[key], 0);
  const source = sum > 0 ? base : DEFAULT_WEIGHTS;
  sum = KEYS.reduce((total, key) => total + source[key], 0);
  return Object.fromEntries(KEYS.map((key) => [key, source[key] / sum]));
};

// One plain object for the services. Services never read process.env themselves.
export const recConfig = () => ({
  weights: normalizeWeights({
    ai: env.REC_WEIGHT_AI,
    sim: env.REC_WEIGHT_SIM,
    pop: env.REC_WEIGHT_POP,
    fb: env.REC_WEIGHT_FB,
  }),
  aiCandidates: env.REC_AI_CANDIDATES,
  candidateCap: env.REC_CANDIDATE_CAP,
  resultCap: env.REC_RESULT_CAP,
  cacheTtlMs: env.REC_CACHE_TTL_SEC * 1000,
  cacheMax: env.REC_CACHE_MAX_ENTRIES,
  aiTtlMs: env.REC_AI_CACHE_TTL_SEC * 1000,
  halfLifeDays: env.REC_HALF_LIFE_DAYS,
  groq: {
    model: env.GROQ_MODEL,
    timeoutMs: env.GROQ_TIMEOUT_MS,
    cooldownMs: env.GROQ_COOLDOWN_SEC * 1000,
  },
});
