import { norm, clamp } from "../../utils/similarity.js";

/*
| Taste profile: turns what a profile DID (watched, started, My List, feedback) into weights for
| genres, cast and languages. Pure code: no DB, no network, `now` is injected.
|
| interactions = [{ movie, kind, at, percent }]
|   movie  lean Movie doc (_id, genres, cast, language, ...)
|   kind   "completed" | "in_progress" | "watchlist" | "more_like_this" | "already_watched" | "not_interested"
|   at     Date used for recency decay
|   percent only for in_progress
*/

const DAY_MS = 24 * 60 * 60 * 1000;
export const TITLE_CLAMP = { min: -3, max: 6 }; // one title can never dominate
const AFFINITY_FLOOR = -0.5; // a dislike never outweighs a strong like (decision 3)
const COLD_START_BELOW = 3.0;
const CAST_SPREAD = 0.6;
const CAST_NAMES = 5;
const MIN_PROGRESS_PERCENT = 10;
const SEED_PROGRESS_PERCENT = 50;

const BASE_WEIGHT = {
  completed: 3.0,
  watchlist: 2.0,
  more_like_this: 4.0,
  already_watched: 1.0,
  not_interested: -3.0,
};

// Base weight of one interaction, or 0 when it carries no signal (e.g. a 4% sample).
export const baseWeight = ({ kind, percent }) => {
  if (kind === "in_progress") {
    return Number.isFinite(percent) && percent >= MIN_PROGRESS_PERCENT ? 1.0 + (1.5 * percent) / 100 : 0;
  }
  return BASE_WEIGHT[kind] ?? 0;
};

// Signals fade: weight x 0.5^(ageDays / halfLifeDays). Age is never negative.
export const decayFactor = (at, now, halfLifeDays) => {
  const time = at instanceof Date ? at.getTime() : new Date(at ?? now).getTime();
  const ageDays = Math.max(0, (now.getTime() - (Number.isFinite(time) ? time : now.getTime())) / DAY_MS);
  return Math.pow(0.5, ageDays / halfLifeDays);
};

const idOf = (movie) => String(movie._id);
const unique = (list) => [...new Set((list ?? []).map(norm).filter(Boolean))];

// weight / maxPositive, clamped to [-0.5, 1]. With no positive weight at all, everything is <= 0.
const toAffinity = (weights) => {
  let maxPositive = 0;
  let maxAbs = 0;
  for (const value of weights.values()) {
    if (value > maxPositive) maxPositive = value;
    maxAbs = Math.max(maxAbs, Math.abs(value));
  }
  const affinity = new Map();
  for (const [key, value] of weights) {
    const scaled =
      maxPositive > 0
        ? value / maxPositive
        : maxAbs > 0
          ? value / maxAbs // only dislikes: scale to [-1, 0] before the floor
          : 0;
    affinity.set(key, clamp(scaled, AFFINITY_FLOOR, 1));
  }
  return affinity;
};

export const buildTasteProfile = ({ interactions = [], now = new Date(), halfLifeDays = 30 } = {}) => {
  const half = halfLifeDays > 0 ? halfLifeDays : 30;

  // 1 + 2: decay each interaction, sum per title, clamp the title's total.
  const titles = new Map(); // id -> { movie, total, completedWeight, lastAt, lastNonNegAt }
  let positiveBase = 0;
  let counted = 0;
  for (const interaction of interactions) {
    if (!interaction?.movie?._id) continue;
    const base = baseWeight(interaction);
    if (base === 0) continue;
    counted++;
    if (base > 0) positiveBase += base;

    const weight = base * decayFactor(interaction.at, now, half);
    const id = idOf(interaction.movie);
    const entry = titles.get(id) ?? { movie: interaction.movie, total: 0, completedWeight: 0, lastAt: 0 };
    entry.total += weight;
    if (interaction.kind === "completed") entry.completedWeight += weight;
    const time = new Date(interaction.at ?? now).getTime();
    if (interaction.kind !== "not_interested" && time > entry.lastAt) entry.lastAt = time;
    titles.set(id, entry);
  }

  // 3: spread each title's (clamped) total to its genres, first 5 cast names and language.
  const genreWeights = new Map();
  const castWeights = new Map();
  const languageWeights = new Map();
  const add = (map, key, value) => map.set(key, (map.get(key) ?? 0) + value);

  for (const entry of titles.values()) {
    const total = clamp(entry.total, TITLE_CLAMP.min, TITLE_CLAMP.max);
    const genres = unique(entry.movie.genres);
    for (const genre of genres) add(genreWeights, genre, total / Math.sqrt(genres.length));
    for (const name of unique((entry.movie.cast ?? []).slice(0, CAST_NAMES))) add(castWeights, name, CAST_SPREAD * total);
    const language = norm(entry.movie.language);
    if (language) add(languageWeights, language, total);
  }

  // likedTitles: every More Like This title + the 5 completed titles with the highest weight.
  const likedByFeedback = interactions
    .filter((i) => i?.kind === "more_like_this" && i.movie?._id)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .map((i) => i.movie);
  const topCompleted = [...titles.values()]
    .filter((entry) => entry.completedWeight > 0)
    .sort((a, b) => b.completedWeight - a.completedWeight || (idOf(a.movie) < idOf(b.movie) ? -1 : 1))
    .slice(0, 5)
    .map((entry) => entry.movie);
  const likedTitles = [];
  const seen = new Set();
  for (const movie of [...likedByFeedback, ...topCompleted]) {
    if (!seen.has(idOf(movie))) {
      seen.add(idOf(movie));
      likedTitles.push(movie);
    }
  }

  // recentTitles: last 8 distinct titles the profile engaged with (a dislike is not "recent viewing").
  const recentTitles = [...titles.values()]
    .filter((entry) => entry.lastAt > 0)
    .sort((a, b) => b.lastAt - a.lastAt || (idOf(a.movie) < idOf(b.movie) ? -1 : 1))
    .slice(0, 8)
    .map((entry) => entry.movie);

  return {
    genreAffinity: toAffinity(genreWeights),
    castAffinity: toAffinity(castWeights),
    languageAffinity: toAffinity(languageWeights),
    likedTitles,
    recentTitles,
    interactionCount: counted,
    // Too little to personalize from (decision 6): the orchestrator skips Groq and ranks by popularity.
    coldStart: positiveBase < COLD_START_BELOW,
  };
};

// Titles used by the feedback score: [{ movie, at }] for More Like This and Not Interested.
export const feedbackTitles = (interactions = []) => ({
  liked: interactions.filter((i) => i?.kind === "more_like_this" && i.movie?._id).map(({ movie, at }) => ({ movie, at })),
  disliked: interactions.filter((i) => i?.kind === "not_interested" && i.movie?._id).map(({ movie, at }) => ({ movie, at })),
});

// Seeds for the "Because you ..." rows:
//   watched = most recent completed title, or one with at least 50 percent progress (by `at`)
//   liked   = latest More Like This title that is not the same title as `watched`
export const pickSeeds = (interactions = []) => {
  const latest = (list) => [...list].sort((a, b) => new Date(b.at) - new Date(a.at) || (idOf(a.movie) < idOf(b.movie) ? -1 : 1));
  const watchedPool = interactions.filter(
    (i) => i?.movie?._id && (i.kind === "completed" || (i.kind === "in_progress" && i.percent >= SEED_PROGRESS_PERCENT)),
  );
  const watched = latest(watchedPool)[0]?.movie ?? null;
  const liked =
    latest(interactions.filter((i) => i?.kind === "more_like_this" && i.movie?._id)).find(
      (i) => !watched || idOf(i.movie) !== idOf(watched),
    )?.movie ?? null;
  return { watched, liked };
};
