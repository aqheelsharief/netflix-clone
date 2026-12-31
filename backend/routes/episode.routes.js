import express from "express";
import * as episodeController from "../controllers/episode.controller.js";
import protect, { requireAdmin } from "../middleware/auth.middleware.js";
import { withOwnedProfile } from "../middleware/ownedProfile.middleware.js";
import noStore from "../middleware/noStore.js";
import validate from "../middleware/validate.js";
import validateObjectId from "../middleware/validateObjectId.js";
import upload, { verifyVideoUpload } from "../middleware/upload.middleware.js";
import * as loaders from "../middleware/seriesLoaders.middleware.js";
import { auditOnSuccess as log } from "../middleware/auditOnSuccess.js";
import { episodeTarget } from "./auditTargets.js";
import { adminWriteLimiter, episodeUploadLimiter } from "../middleware/rateLimit.middleware.js";
import { episodeUpdateSchema, publishSchema } from "../validators/series.schema.js";

/*
| /api/episodes
|   V6  GET    /:episodeId          viewer: protect -> withOwnedProfile -> id -> loadVisibleEpisode (404, then 403) -> controller
|   A13 PATCH  /:episodeId          admin multipart: same safe order as episode create (loader, limiter, upload, verify, validate)
|   A14 PATCH  /:episodeId/publish  admin
|   A15 DELETE /:episodeId          admin
| The viewer GET and the admin PATCH/DELETE share a path but have different verbs, so they never collide.
| There is deliberately no admin GET for one episode: the admin episode list (A8) returns everything the edit form needs.
*/
export const createEpisodeRouter = ({
  controllers = episodeController,
  guard = { protect, requireAdmin, withOwnedProfile, noStore },
  middleware = loaders,
  limiters = { write: adminWriteLimiter, upload: episodeUploadLimiter },
  uploadChain = [upload.single("video"), verifyVideoUpload],
} = {}) => {
  const router = express.Router();
  const { protect: A, requireAdmin: ADMIN, withOwnedProfile: PROF, noStore: NOSTORE } = guard;
  const OID = validateObjectId;

  router.use(A, NOSTORE);

  router.get("/:episodeId", PROF, OID("episodeId"), middleware.loadVisibleEpisode, controllers.getEpisode); // V6
  router.patch(
    "/:episodeId",
    ADMIN,
    OID("episodeId"),
    middleware.loadAdminEpisode,
    log("episode.update", episodeTarget),
    limiters.upload,
    ...uploadChain,
    validate(episodeUpdateSchema),
    controllers.updateEpisode,
  ); // A13
  router.patch("/:episodeId/publish", ADMIN, OID("episodeId"), middleware.loadAdminEpisode, log((req) => (req.body.isPublished ? "episode.publish" : "episode.unpublish"), episodeTarget), limiters.write, validate(publishSchema), controllers.setEpisodePublished); // A14
  router.delete("/:episodeId", ADMIN, OID("episodeId"), middleware.loadAdminEpisode, log("episode.delete", episodeTarget), limiters.write, controllers.deleteEpisode); // A15

  return router;
};

export default createEpisodeRouter();
