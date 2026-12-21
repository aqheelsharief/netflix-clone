import { recommendationService as defaultService } from "../services/recommendation/index.js";
import * as defaultSeries from "../services/seriesDiscoveryService.js";

/*
| Thin HTTP layer for recommendations (doc 4). Reads only req.profile (set by withOwnedProfile) and
| req.validated; calls ONE service method; returns its result untouched. Known failures are HttpErrors
| thrown by the service (404 / 403); Express 5 forwards them to the error handler by itself.
|
| Logs one `[rec]` line per call: profile id, counts, source, cache hit, latency. Never titles,
| the profile name or the search text (only its length).
*/
const countItems = (result) =>
  (result.rows ?? []).reduce((sum, row) => sum + row.items.length, 0) + (result.items?.length ?? 0);

export const createRecommendationController = ({ service = defaultService, series = null, logger = console, clock = () => Date.now() } = {}) => {
  const log = (kind, req, result, started, extra = "") =>
    logger.info(
      `[rec] ${kind} profile=${req.profile._id} source=${result.source ?? "-"} rows=${result.rows?.length ?? 0} ` +
        `items=${countItems(result)} cacheHit=${result.cacheHit ?? false}${extra} ms=${clock() - started}`,
    );

  const getHome = async (req, res) => {
    const started = clock();
    const result = await service.getHome(req.profile);
    log("home", req, result, started);
    // Series get one extra row. It must never break the response, so a failure just leaves it out.
    // The snapshot object may be the cached one: copy, never mutate.
    const row = await series?.seriesHomeRow(req.profile).catch((error) => {
      logger.warn?.(`[rec] series row failed: ${error.message}`);
      return null;
    });
    // No duplicates: drop series the engine already placed in a row above.
    const shown = new Set((result.rows ?? []).flatMap((r) => r.items.map((item) => item.id)));
    const items = row?.items.filter((item) => !shown.has(item.id)) ?? [];
    res.json(items.length ? { ...result, rows: [...(result.rows ?? []), { ...row, items }] } : result);
  };

  // No snapshotId = "page 1 of the live snapshot".
  const getPage = async (req, res) => {
    const started = clock();
    const { snapshotId, page, limit } = req.validated.query;
    const result = await service.getPage(req.profile, { snapshotId, page, limit });
    log("page", req, result, started, ` page=${page}`);
    res.json(result);
  };

  const getSimilar = async (req, res) => {
    const started = clock();
    const result = await service.getSimilar(req.profile, req.validated.params.id, req.validated.query.limit);
    log("similar", req, result, started);
    res.json(result);
  };

  const search = async (req, res) => {
    const started = clock();
    const { q, limit } = req.validated.query;
    const result = await service.search(req.profile, { query: q, limit });
    log("search", req, result, started, ` qLen=${q.length}`);
    if (!series) return res.json(result);
    const hits = await series.searchSeries(req.profile, q, { limit }).catch((error) => {
      logger.warn?.(`[rec] series search failed: ${error.message}`);
      return [];
    });
    // `movies` = the old movie-only list (legacy clients); `items` = movies then series, each with `kind`.
    // A series whose title equals the query exactly goes first.
    const movies = result.items ?? [];
    const exact = (q || "").trim().toLowerCase();
    const first = hits.filter((hit) => hit.title.toLowerCase() === exact);
    const rest = hits.filter((hit) => hit.title.toLowerCase() !== exact);
    const items = [...first, ...movies.map((movie) => ({ ...movie, kind: "movie" })), ...rest];
    res.json({ ...result, movies, items });
  };

  return { getHome, getPage, getSimilar, search };
};

// Production wiring: series are on. Tests that build the controller without `series` get the old movie-only behaviour.
export const { getHome, getPage, getSimilar, search } = createRecommendationController({ series: defaultSeries });
