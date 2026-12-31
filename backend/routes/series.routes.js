import express from "express";
import * as seriesController from "../controllers/series.controller.js";
import * as seasonController from "../controllers/season.controller.js";
import protect, { requireAdmin } from "../middleware/auth.middleware.js";
import { withOwnedProfile } from "../middleware/ownedProfile.middleware.js";
import noStore from "../middleware/noStore.js";
import validate from "../middleware/validate.js";
import validateObjectId from "../middleware/validateObjectId.js";
import validateIntParam from "../middleware/validateIntParam.js";
import * as loaders from "../middleware/seriesLoaders.middleware.js";
import { auditOnSuccess as log } from "../middleware/auditOnSuccess.js";
import { seriesTarget, seasonTarget } from "./auditTargets.js";
import { adminWriteLimiter } from "../middleware/rateLimit.middleware.js";
import { seriesCreateSchema, seriesUpdateSchema, seasonCreateSchema, publishSchema } from "../validators/series.schema.js";

/*
| /api/series  (doc 3). Chains are written in execution order; the order is part of the design:
| identity -> profile/role -> id -> loader -> limiter -> body validation -> controller.
|
|   VIEWER (V1 to V5): protect -> withOwnedProfile (profile is the caller's) -> ids -> loader
|                      (visibility 404, then maturity 403) -> controller. Never anonymous (S14).
|   ADMIN  (A1 to A7): protect -> requireAdmin -> ids -> loader -> adminWriteLimiter -> validate -> controller.
|
| Registration order matters: the literal "admin" paths are registered BEFORE "/:seriesId", so "admin" can never
| be read as an id.
|
| createSeriesRouter takes its dependencies so tests can swap the database-bound pieces; the default export wires the real ones.
*/
export const createSeriesRouter = ({
  controllers = { ...seriesController, ...seasonController },
  guard = { protect, requireAdmin, withOwnedProfile, noStore },
  middleware = loaders,
  limiter = adminWriteLimiter,
} = {}) => {
  const router = express.Router();
  const { protect: A, requireAdmin: ADMIN, withOwnedProfile: PROF, noStore: NOSTORE } = guard;
  const OID = validateObjectId;
  const WL = limiter;

  // Every response here can hold per-profile data or drafts: never cache.
  router.use(A, NOSTORE);

  // ---- static paths first ----
  router.get("/", PROF, controllers.listSeries); // V1
  router.get("/admin/list", ADMIN, controllers.adminListSeries); // A1
  router.get("/admin/:seriesId", ADMIN, OID("seriesId"), middleware.loadAdminSeries, controllers.adminGetSeries); // A2

  router.post("/", ADMIN, log("series.create", seriesTarget), WL, validate(seriesCreateSchema), controllers.createSeries); // A3

  // ---- viewer ----
  router.get("/:seriesId", PROF, OID("seriesId"), middleware.loadVisibleSeries, controllers.getSeries); // V2
  router.get("/:seriesId/similar", PROF, OID("seriesId"), middleware.loadVisibleSeries, controllers.getSimilarSeries); // V3
  router.get("/:seriesId/seasons", PROF, OID("seriesId"), middleware.loadVisibleSeries, controllers.listSeasons); // V4
  router.get(
    "/:seriesId/seasons/:seasonNumber/episodes",
    PROF,
    OID("seriesId"),
    validateIntParam("seasonNumber", { min: 1, max: 99 }),
    middleware.loadVisibleSeasonByNumber,
    controllers.listSeasonEpisodes,
  ); // V5

  // ---- admin writes ----
  router.patch("/:seriesId", ADMIN, OID("seriesId"), middleware.loadAdminSeries, log("series.update", seriesTarget), WL, validate(seriesUpdateSchema), controllers.updateSeries); // A4
  router.patch("/:seriesId/publish", ADMIN, OID("seriesId"), middleware.loadAdminSeries, log((req) => (req.body.isPublished ? "series.publish" : "series.unpublish"), seriesTarget), WL, validate(publishSchema), controllers.setSeriesPublished); // A5
  router.delete("/:seriesId", ADMIN, OID("seriesId"), middleware.loadAdminSeries, log("series.delete", seriesTarget), WL, controllers.deleteSeries); // A6
  router.post("/:seriesId/seasons", ADMIN, OID("seriesId"), middleware.loadAdminSeries, log("season.create", seasonTarget), WL, validate(seasonCreateSchema), controllers.createSeason); // A7

  return router;
};

export default createSeriesRouter();
