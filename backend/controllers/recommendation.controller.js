import { recommendationService as defaultService } from "../services/recommendation/index.js";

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

export const createRecommendationController = ({ service = defaultService, logger = console, clock = () => Date.now() } = {}) => {
  const log = (kind, req, result, started, extra = "") =>
    logger.info(
      `[rec] ${kind} profile=${req.profile._id} source=${result.source ?? "-"} rows=${result.rows?.length ?? 0} ` +
        `items=${countItems(result)} cacheHit=${result.cacheHit ?? false}${extra} ms=${clock() - started}`,
    );

  const getHome = async (req, res) => {
    const started = clock();
    const result = await service.getHome(req.profile);
    log("home", req, result, started);
    res.json(result);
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
    res.json(result);
  };

  return { getHome, getPage, getSimilar, search };
};

export const { getHome, getPage, getSimilar, search } = createRecommendationController();
