import { norm, clamp, cosine, jaccard, overlap } from "../../utils/similarity.js";
import { decayFactor } from "./tasteProfile.js";

/*
| Scoring: every component is a number from 0 to 1, then they are blended with the weights.
| Pure code, injected `now`. Identical input always gives identical output.
|
|   score = (wAI*A + wSim*S + wPop*P + wFb*F) / (sum of the ACTIVE weights)
|
|   A  Groq score / 100 (0 for titles the AI did not rank)
|   S  similarity to the profile's taste       = 0.70 genres + 0.20 cast + 0.10 language
|   P  popularity                              = 0.45 views + 0.20 quality + 0.15 top10 + 0.20 recency
|   F  feedback (More Like This / Not Interested), 0.5 = neutral
*/

const DAY_MS = 24 * 60 * 60 * 1000;
const CAST_NAMES = 5;
const round6 = (x) => Math.round(x * 1e6) / 1e6;
const idOf = (movie) => String(movie._id);
const byIdAsc = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------- S: similarity to the taste profile ----------
export const similarityScore = (movie, taste, profile) => {
  const genres = [...new Set((movie.genres ?? []).map(norm).filter(Boolean))];

  // G: cosine between the title's genres and the profile's LIKED genres, then a mild penalty
  // for genres the profile dislikes.
  const likedGenres = new Map();
  for (const [genre, affinity] of taste.genreAffinity) if (affinity > 0) likedGenres.set(genre, affinity);
  const vector = new Map(genres.map((genre) => [genre, 1]));
  let G = cosine(vector, likedGenres);
  if (genres.length) {
    const dislike = genres.reduce((sum, genre) => sum + Math.min(0, taste.genreAffinity.get(genre) ?? 0), 0) / genres.length;
    G += 0.5 * dislike;
  }
  G = clamp(G, 0, 1);

  // C: liked cast among the first 5 names (2.0 of summed affinity = full marks).
  const names = [...new Set((movie.cast ?? []).slice(0, CAST_NAMES).map(norm).filter(Boolean))];
  const C = Math.min(1, names.reduce((sum, name) => sum + Math.max(0, taste.castAffinity.get(name) ?? 0), 0) / 2);

  // L: the profile's own language counts most, watched languages add a little.
  const language = norm(movie.language);
  const L =
    0.6 * (language !== "" && language === norm(profile?.language) ? 1 : 0) +
    0.4 * clamp(taste.languageAffinity.get(language) ?? 0, 0, 1);

  return 0.7 * G + 0.2 * C + 0.1 * L;
};

// ---------- P: popularity ----------
// Quality: the only numeric quality signal is the admin-typed `match` (1..100). `rating` is a display
// string ("TV-14") and is never used for logic. Missing, 0 or out-of-range = neutral 0.5.
export const qualityScore = (match) =>
  typeof match === "number" && Number.isFinite(match) && match >= 1 && match <= 100 ? match / 100 : 0.5;

export const popularityScore = (movie, { maxViews, now }) => {
  const views = Math.max(0, movie.views ?? 0);
  const V = maxViews > 0 ? Math.min(1, Math.log1p(views) / Math.log1p(maxViews)) : 0;
  const Q = qualityScore(movie.match);
  const T = movie.isTop10 ? 1 : 0;

  let R;
  if (movie.isNewRelease) {
    R = 1;
  } else {
    const date = movie.releaseDate ?? movie.createdAt;
    const time = date ? new Date(date).getTime() : NaN;
    R = Number.isFinite(time) ? Math.pow(0.5, Math.max(0, now.getTime() - time) / DAY_MS / 180) : 0;
  }
  return 0.45 * V + 0.2 * Q + 0.15 * T + 0.2 * R;
};

// ---------- F: feedback ----------
// How alike two titles are: 70% genres, 30% cast (first 5 names, share of A's names found in B).
export const titleSimilarity = (a, b) =>
  0.7 * jaccard(a.genres, b.genres) +
  0.3 * overlap((a.cast ?? []).slice(0, CAST_NAMES), (b.cast ?? []).slice(0, CAST_NAMES));

// liked / disliked = [{ movie, at }]. A title is never compared with itself. No feedback = 0.5.
export const feedbackScore = (movie, { liked = [], disliked = [] } = {}, { now, halfLifeDays = 30 } = {}) => {
  const best = (list) =>
    list.reduce((max, { movie: other, at }) => {
      if (idOf(other) === idOf(movie)) return max;
      return Math.max(max, titleSimilarity(movie, other) * decayFactor(at, now, halfLifeDays));
    }, 0);
  const raw = clamp(best(liked) - 0.6 * best(disliked), -1, 1);
  return (raw + 1) / 2;
};

// ---------- blend ----------
// parts = {A, S, P, F}, weights = {ai, sim, pop, fb}. Without the AI its weight leaves BOTH the
// numerator and the denominator, so the other three still add up to a full 0..1 score.
export const blendScores = (parts, weights, { aiActive = true } = {}) => {
  const wAi = aiActive ? weights.ai : 0;
  const denominator = wAi + weights.sim + weights.pop + weights.fb;
  if (denominator <= 0) return 0;
  return (wAi * parts.A + weights.sim * parts.S + weights.pop * parts.P + weights.fb * parts.F) / denominator;
};

// ---------- rank ----------
// aiScores: Map<id, { score (0..100), reason? }> (or a plain number). Titles the AI skipped get A = 0.
export const rankCandidates = ({
  candidates,
  taste,
  profile,
  feedbackTitles = { liked: [], disliked: [] },
  aiScores = new Map(),
  weights,
  now,
  coldStart = false,
  aiActive = false,
  halfLifeDays = 30,
}) => {
  const maxViews = candidates.reduce((max, movie) => Math.max(max, movie.views ?? 0), 0);

  const ranked = candidates.map((movie) => {
    const id = idOf(movie);
    const ai = aiScores.get?.(id);
    const aiValue = typeof ai === "number" ? ai : (ai?.score ?? 0);
    const parts = {
      A: clamp(aiValue / 100, 0, 1),
      S: similarityScore(movie, taste, profile),
      P: popularityScore(movie, { maxViews, now }),
      F: feedbackScore(movie, feedbackTitles, { now, halfLifeDays }),
    };

    let score;
    if (coldStart) {
      // Cold start (decision 6): popularity plus the profile's language, nothing else.
      const Lp = norm(movie.language) !== "" && norm(movie.language) === norm(profile?.language) ? 1 : 0;
      score = 0.7 * parts.P + 0.3 * Lp;
    } else {
      score = blendScores(parts, weights, { aiActive });
    }
    score = round6(score);

    return {
      movie,
      score,
      parts,
      matchPct: clamp(Math.round(score * 100), 1, 99),
      reason: typeof ai === "object" && ai?.reason ? ai.reason : undefined,
    };
  });

  // Deterministic order: score, then popularity, then _id (so equal inputs never swap places).
  return ranked.sort(
    (a, b) => b.score - a.score || b.parts.P - a.parts.P || byIdAsc(idOf(a.movie), idOf(b.movie)),
  );
};

// ---------- diversity (Should) ----------
// Greedy over the top `top` titles: next pick maximizes score - 0.08 * (highest genre jaccard to the
// last 5 picks). Stops one genre from filling the whole row. Scores are NOT changed, only the order.
export const diversify = (ranked, { top = 40, penalty = 0.08 } = {}) => {
  const pool = ranked.slice(0, top);
  const rest = ranked.slice(top);
  const picked = [];
  while (pool.length) {
    const recent = picked.slice(-5);
    let bestIndex = 0;
    let bestValue = -Infinity;
    pool.forEach((item, index) => {
      const similar = recent.reduce((max, other) => Math.max(max, jaccard(item.movie.genres, other.movie.genres)), 0);
      const value = item.score - penalty * similar;
      if (value > bestValue + 1e-12) {
        bestValue = value;
        bestIndex = index;
      }
    });
    picked.push(pool.splice(bestIndex, 1)[0]);
  }
  return [...picked, ...rest];
};

// ---------- rows + duplicate prevention ----------
const toEntry = (item) => ({
  id: idOf(item.movie),
  contentType: item.movie.contentType ?? "movie",
  score: item.score,
  matchPct: item.matchPct,
  reason: item.reason,
});

/*
| Splits the ranked list into rows. Every title appears exactly once across rows and topPicks.
|   Top Picks starts with ranked[0..19]
|   "Because you watched X": from ranked[20..], titles similar to X, best first, up to 15 (needs 4+)
|   "Because you liked Y":   same, from what is still unclaimed
|   Top Picks continues with everything left of ranked[20..] (this is the list "Load more" pages through)
*/
export const buildRows = ({ ranked, seeds = {}, topSize = 20, rowSize = 15, minRowSize = 4 }) => {
  const head = ranked.slice(0, topSize);
  let tail = ranked.slice(topSize);
  const rows = [];

  const makeRow = (kind, seed) => {
    if (!seed) return;
    const chosen = tail
      .map((item) => ({ item, sim: titleSimilarity(item.movie, seed) }))
      .filter(({ item, sim }) => sim > 0 && idOf(item.movie) !== idOf(seed))
      .sort(
        (a, b) =>
          0.6 * b.sim + 0.4 * b.item.score - (0.6 * a.sim + 0.4 * a.item.score) ||
          byIdAsc(idOf(a.item.movie), idOf(b.item.movie)),
      )
      .slice(0, rowSize);
    if (chosen.length < minRowSize) return; // too thin to be worth a row
    const claimed = new Set(chosen.map(({ item }) => idOf(item.movie)));
    tail = tail.filter((item) => !claimed.has(idOf(item.movie)));
    rows.push({
      key: `${kind}_${idOf(seed)}`,
      seed: { id: idOf(seed), title: seed.title },
      entries: chosen.map(({ item }) => toEntry(item)),
    });
  };

  makeRow("because_watched", seeds.watched);
  makeRow("because_liked", seeds.liked);

  return { rows, topPicks: [...head, ...tail].map(toEntry) };
};
