import { randomBytes } from "node:crypto";
import HttpError from "../../utils/HttpError.js";
import { allowedRatings, canProfileWatch } from "../../utils/maturity.js";
import { clamp } from "../../utils/similarity.js";
import { buildTasteProfile, feedbackTitles, pickSeeds } from "./tasteProfile.js";
import { buildExclusionSet, contentKey } from "./candidates.js";
import { rankCandidates, diversify, buildRows, similarityScore, popularityScore, titleSimilarity } from "./scoring.js";
import { toItem, rowTitle } from "./presenter.js";

/*
| Orchestrator (doc 2, 5.2). Talks only to the injected `repos`, `aiRanker`, `cache`, so it is tested
| with in-memory fakes. AI failure is never an error: it only changes `source`.
|
|   getHome(profile)                      -> { snapshotId, source, generatedAt, rows, nextPage }
|   getPage(profile, {snapshotId,page,limit}) -> { snapshotId, page, items, hasMore } | { reset: true, ...home }
|   getSimilar(profile, movieId, limit)   -> { seedId, items }
|   search(profile, { query, limit })     -> { query, source: "ai"|"text", items }
|
| Kids safety layer 2 lives in `hydrate`: every title is re-checked (exists, published, canProfileWatch)
| on EVERY response, cached or not.
*/
const SEARCH_FETCH = 100;
const SEARCH_SHORTLIST = 40;
const FIRST_PAGE_SIZE = 20;

const idOf = (movie) => String(movie._id);
const byIdAsc = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const createRecommendationService = ({
  repos,
  aiRanker,
  cache,
  config,
  clock = () => Date.now(),
  logger = console,
  makeId = () => randomBytes(6).toString("hex"),
} = {}) => {
  // ---------- build (the expensive path) ----------
  const buildSnapshot = async (profile) => {
    const now = new Date(clock());
    const profileId = String(profile._id);

    const [watchlist, progress, feedback] = await Promise.all([
      repos.getWatchlist(profileId),
      repos.getProgress(profileId),
      repos.getFeedback(profileId),
    ]);

    const interactedIds = [
      ...new Set([...watchlist.map((w) => w.contentId), ...progress.map((p) => p.contentId), ...feedback.map((f) => f.contentId)]),
    ];
    const movies = interactedIds.length ? await repos.getMoviesByIds(interactedIds) : [];
    const byId = new Map(movies.filter((m) => m.isPublished !== false).map((m) => [idOf(m), m]));

    const interactions = [];
    const push = (contentId, kind, at, extra = {}) => {
      const movie = byId.get(String(contentId));
      if (movie) interactions.push({ movie, kind, at, ...extra });
    };
    for (const w of watchlist) push(w.contentId, "watchlist", w.addedAt);
    for (const p of progress) {
      if (p.status === "completed") push(p.contentId, "completed", p.lastPlayedAt);
      else push(p.contentId, "in_progress", p.lastPlayedAt, { percent: p.percent });
    }
    for (const f of feedback) {
      if (f.sentiment) push(f.contentId, f.sentiment, f.sentimentAt);
      if (f.watched) push(f.contentId, "already_watched", f.watchedAt);
    }

    const taste = buildTasteProfile({ interactions, now, halfLifeDays: config.halfLifeDays });
    const exclusion = buildExclusionSet({
      watchlistIds: watchlist.map((w) => w.contentId),
      completedIds: progress.filter((p) => p.status === "completed").map((p) => p.contentId),
      inProgressIds: progress.filter((p) => p.status !== "completed").map((p) => p.contentId),
      notInterestedIds: feedback.filter((f) => f.sentiment === "not_interested").map((f) => f.contentId),
      watchedIds: feedback.filter((f) => f.watched).map((f) => f.contentId),
    });

    const candidates = await repos.findCandidates(profile, exclusion, { cap: config.candidateCap });
    const common = {
      candidates,
      taste,
      profile,
      feedbackTitles: feedbackTitles(interactions),
      weights: config.weights,
      now,
      halfLifeDays: config.halfLifeDays,
    };

    let ranked;
    let source;
    if (taste.coldStart) {
      ranked = rankCandidates({ ...common, coldStart: true, aiActive: false });
      source = "cold_start";
    } else {
      const heuristic = rankCandidates({ ...common, aiActive: false });
      const shortlist = heuristic.slice(0, config.aiCandidates).map((item) => item.movie);
      const ai = shortlist.length
        ? await aiRanker.rankHome({ profileId, profile, taste, shortlist })
        : null;
      if (ai) {
        source = "ai";
        const full = rankCandidates({ ...common, aiScores: ai.scores, aiActive: true });
        const inShortlist = new Set(shortlist.map(idOf));
        const shortlistMin = full.filter((i) => inShortlist.has(idOf(i.movie))).reduce((min, i) => Math.min(min, i.score), 1);
        const hById = new Map(heuristic.map((item) => [idOf(item.movie), item]));
        // Titles outside the shortlist keep H x 0.9, and never above the lowest shortlist score,
        // so an unseen tail title cannot outrank something the AI looked at.
        ranked = full
          .map((item) => {
            const id = idOf(item.movie);
            if (inShortlist.has(id)) return item;
            const h = hById.get(id);
            const score = Math.max(0, Math.min(h.score * 0.9, shortlistMin - 1e-6));
            return { ...h, score, matchPct: clamp(Math.round(score * 100), 1, 99), reason: undefined };
          })
          .sort((a, b) => b.score - a.score || b.parts.P - a.parts.P || byIdAsc(idOf(a.movie), idOf(b.movie)));
      } else {
        source = "heuristic";
        ranked = heuristic;
      }
    }

    ranked = diversify(ranked).slice(0, config.resultCap);
    const { rows, topPicks } = buildRows({ ranked, seeds: pickSeeds(interactions) });
    const entry = (e) => ({ id: e.id, score: e.score, matchPct: e.matchPct, reason: e.reason });

    return {
      snapshotId: makeId(),
      profileId,
      createdAt: now.toISOString(),
      source,
      topPicks: topPicks.slice(0, FIRST_PAGE_SIZE).map(entry),
      rows: rows.map((r) => ({ key: r.key, seed: r.seed, entries: r.entries.map(entry) })),
      list: topPicks.slice(FIRST_PAGE_SIZE).map(entry),
      feedback: Object.fromEntries(feedback.map((f) => [f.contentId, { sentiment: f.sentiment, watched: f.watched }])),
      taste, // never sent to a client; lets search personalise without building a snapshot
    };
  };

  // ---------- hydration + serve-time re-check (Kids safety layer 2) ----------
  const hydrate = async (profile, groups, feedbackMap = {}) => {
    const ids = [...new Set(groups.flat().map((e) => e.id))];
    const movies = ids.length ? await repos.getMoviesByIds(ids) : [];
    const byId = new Map(movies.map((m) => [idOf(m), m]));
    return groups.map((entries) =>
      entries
        .map((e) => {
          const movie = byId.get(e.id);
          if (!movie || !movie.isPublished) return null;
          if (!canProfileWatch(profile, movie.maturityRating)) return null;
          return toItem(movie, { matchPct: e.matchPct, reason: e.reason, feedback: feedbackMap[e.id] });
        })
        .filter(Boolean),
    );
  };

  const toHome = async (profile, snapshot) => {
    const groups = [snapshot.topPicks, ...snapshot.rows.map((r) => r.entries)];
    const [top, ...rest] = await hydrate(profile, groups, snapshot.feedback);
    const rows = [];
    if (top.length) {
      rows.push({ key: "top_picks", title: rowTitle("top_picks", { source: snapshot.source, profileName: profile.name }), items: top });
    }
    snapshot.rows.forEach((row, index) => {
      if (rest[index].length) {
        rows.push({ key: row.key, title: rowTitle(row.key, { seed: row.seed }), items: rest[index] });
      }
    });
    return {
      snapshotId: snapshot.snapshotId,
      source: snapshot.source,
      generatedAt: snapshot.createdAt,
      rows,
      nextPage: snapshot.list.length ? 1 : null,
    };
  };

  const withCacheHit = (result, cacheHit) => Object.defineProperty(result, "cacheHit", { value: cacheHit, enumerable: false });

  const live = (profile) => cache.getOrCompute(String(profile._id), () => buildSnapshot(profile));

  // ---------- public ----------
  const getHome = async (profile) => {
    const { snapshot, cacheHit } = await live(profile);
    return withCacheHit(await toHome(profile, snapshot), cacheHit);
  };

  const getPage = async (profile, { snapshotId, page = 1, limit = 20 } = {}) => {
    const cached = snapshotId ? cache.get(String(profile._id)) : null;
    if (snapshotId && (!cached || cached.snapshotId !== snapshotId)) {
      // Gone, expired, invalidated or from another build: tell the client to replace its list.
      const { snapshot, cacheHit } = await live(profile);
      return withCacheHit({ reset: true, ...(await toHome(profile, snapshot)) }, cacheHit);
    }
    const { snapshot, cacheHit } = cached ? { snapshot: cached, cacheHit: true } : await live(profile);
    const start = (page - 1) * limit;
    const slice = snapshot.list.slice(start, start + limit);
    const [items] = await hydrate(profile, [slice], snapshot.feedback);
    return withCacheHit(
      { snapshotId: snapshot.snapshotId, page, items, hasMore: start + limit < snapshot.list.length },
      cacheHit,
    );
  };

  const feedbackMapOf = (rows) => Object.fromEntries(rows.map((f) => [f.contentId, { sentiment: f.sentiment, watched: f.watched }]));

  const getSimilar = async (profile, movieId, limit = 12) => {
    const [seed] = await repos.getMoviesByIds([String(movieId)]);
    if (!seed || !seed.isPublished) throw new HttpError(404, "Title not found", "NOT_FOUND");
    if (!canProfileWatch(profile, seed.maturityRating)) {
      throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
    }
    const now = new Date(clock());
    const feedback = await repos.getFeedback(String(profile._id));
    const exclusion = buildExclusionSet({
      notInterestedIds: feedback.filter((f) => f.sentiment === "not_interested").map((f) => f.contentId),
      watchedIds: feedback.filter((f) => f.watched).map((f) => f.contentId),
    });
    exclusion.add(contentKey("movie", idOf(seed)));

    const candidates = await repos.findCandidates(profile, exclusion, { cap: config.candidateCap });
    const taste = buildTasteProfile({ interactions: [{ movie: seed, kind: "completed", at: now }], now, halfLifeDays: config.halfLifeDays });
    const maxViews = candidates.reduce((max, m) => Math.max(max, m.views ?? 0), 0);

    const ordered = candidates
      .filter((m) => titleSimilarity(m, seed) > 0)
      .map((m) => ({ m, s: similarityScore(m, taste, profile), p: popularityScore(m, { maxViews, now }) }))
      .sort((a, b) => b.s - a.s || b.p - a.p || byIdAsc(idOf(a.m), idOf(b.m)))
      .slice(0, limit)
      .map(({ m }) => ({ id: idOf(m) }));

    const [items] = await hydrate(profile, [ordered], feedbackMapOf(feedback));
    return { seedId: idOf(seed), items };
  };

  const search = async (profile, { query, limit = 20 }) => {
    const matches = await repos.searchMovies(profile, allowedRatings(profile), query, { cap: SEARCH_FETCH });
    if (!matches.length) return { query, source: "text", items: [] };

    const shortlist = matches.slice(0, SEARCH_SHORTLIST);
    const taste = cache.get(String(profile._id))?.taste ?? null; // never triggers a snapshot build
    const aiIds = await aiRanker.rankSearch({ query, profile, taste, candidates: shortlist });

    let orderedIds = matches.map(idOf);
    let source = "text";
    if (Array.isArray(aiIds)) {
      const allowed = new Set(shortlist.map(idOf));
      const first = [...new Set(aiIds.map(String))].filter((id) => allowed.has(id)); // invented ids are ignored
      const claimed = new Set(first);
      // AI order, then shortlist titles it skipped, then the rest of the text order: it can reorder, never remove.
      orderedIds = [...first, ...matches.map(idOf).filter((id) => !claimed.has(id))];
      source = "ai";
    }
    const byId = new Map(matches.map((m) => [idOf(m), m]));
    const feedback = feedbackMapOf(await repos.getFeedback(String(profile._id)));
    const items = orderedIds
      .map((id) => byId.get(id))
      .filter((m) => m && m.isPublished !== false && canProfileWatch(profile, m.maturityRating)) // layer 2
      .slice(0, limit)
      .map((m) => toItem(m, { feedback: feedback[idOf(m)] }));
    return { query, source, items };
  };

  return { getHome, getPage, getSimilar, search, buildSnapshot };
};
