import express from "express";
import * as seasonController from "../controllers/season.controller.js";
import * as episodeController from "../controllers/episode.controller.js";
import protect, { requireAdmin } from "../middleware/auth.middleware.js";
import noStore from "../middleware/noStore.js";
import validate from "../middleware/validate.js";
import validateObjectId from "../middleware/validateObjectId.js";
import upload, { verifyVideoUpload } from "../middleware/upload.middleware.js";
import * as loaders from "../middleware/seriesLoaders.middleware.js";
import { auditOnSuccess as log } from "../middleware/auditOnSuccess.js";
import { seasonTarget, episodeTarget } from "./auditTargets.js";
import { adminWriteLimiter, episodeUploadLimiter } from "../middleware/rateLimit.middleware.js";
import { seasonUpdateSchema, episodeCreateSchema, publishSchema } from "../validators/series.schema.js";

/*
| /api/seasons (admin only, A8 to A12).
|
| A12 (create episode) is the multipart route. Its order is a security and hygiene rule (doc 3, M5):
|   protect -> requireAdmin -> validateObjectId -> loadAdminSeason -> episodeUploadLimiter -> upload.single("video")
|   -> verifyVideoUpload -> validate(episodeCreateSchema) -> controller
| Identity, id and parent are checked and the limiter runs BEFORE multer writes a byte. validate() runs AFTER
| verifyVideoUpload so that a validation failure (status >= 400) triggers its cleanup hook and the uploaded
| file is deleted. The controller itself must answer 400 "Video file is required" when req.file is missing.
*/
export const createSeasonRouter = ({
  controllers = { ...seasonController, ...episodeController },
  guard = { protect, requireAdmin, noStore },
  middleware = loaders,
  limiters = { write: adminWriteLimiter, upload: episodeUploadLimiter },
  uploadChain = [upload.single("video"), verifyVideoUpload],
} = {}) => {
  const router = express.Router();
  const { protect: A, requireAdmin: ADMIN, noStore: NOSTORE } = guard;
  const OID = validateObjectId;

  router.use(A, NOSTORE);

  router.get("/:seasonId/episodes", ADMIN, OID("seasonId"), middleware.loadAdminSeason, controllers.adminListEpisodes); // A8
  router.patch("/:seasonId", ADMIN, OID("seasonId"), middleware.loadAdminSeason, log("season.update", seasonTarget), limiters.write, validate(seasonUpdateSchema), controllers.updateSeason); // A9
  router.patch("/:seasonId/publish", ADMIN, OID("seasonId"), middleware.loadAdminSeason, log((req) => (req.body.isPublished ? "season.publish" : "season.unpublish"), seasonTarget), limiters.write, validate(publishSchema), controllers.setSeasonPublished); // A10
  router.delete("/:seasonId", ADMIN, OID("seasonId"), middleware.loadAdminSeason, log("season.delete", seasonTarget), limiters.write, controllers.deleteSeason); // A11
  router.post(
    "/:seasonId/episodes",
    ADMIN,
    OID("seasonId"),
    middleware.loadAdminSeason,
    log("episode.create", episodeTarget),
    limiters.upload,
    ...uploadChain,
    validate(episodeCreateSchema),
    controllers.createEpisode,
  ); // A12

  return router;
};

export default createSeasonRouter();
