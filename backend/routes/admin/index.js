/*
| /api/admin/*  Guard applied ONCE here, so no admin route can be forgotten:
| no-store -> IP limiter -> protect -> requireStaff -> per-user limiter -> JSON body -> route gates -> controller.
| Every route then carries requirePermission (tests/adminRouteGuards.test.js walks the stack to prove it).
| Route gate order: permission -> limiters -> id -> validation -> controller.
*/
import express from "express";
import protect from "../../middleware/auth.middleware.js";
import adminNoStore from "../../middleware/adminNoStore.js";
import { createRequireStaff } from "../../middleware/requireStaff.js";
import { requirePermission } from "../../middleware/requirePermission.js";
import { auditOnSuccess, liveAudit } from "../../middleware/auditOnSuccess.js";
import { adminApiLimiters } from "../../middleware/rateLimit.middleware.js";
import upload, { verifyVideoUpload } from "../../middleware/upload.middleware.js";
import { adminControllers } from "../../controllers/admin/index.js";
import * as movieController from "../../controllers/movie.controller.js";
import HttpError from "../../utils/HttpError.js";
import { analyticsRoutes } from "./analytics.routes.js";
import { userRoutes, profileRoutes } from "./users.routes.js";
import { contentRoutes } from "./content.routes.js";
import { billingRoutes } from "./billing.routes.js";
import { auditRoutes } from "./audit.routes.js";

export const createAdminRouter = ({
  auth = protect,
  controllers = adminControllers,
  movies = movieController,
  limiters = adminApiLimiters,
  audit = liveAudit,
  uploadChain = [upload.single("video"), verifyVideoUpload],
} = {}) => {
  const deps = {
    c: controllers,
    movies,
    L: limiters,
    uploadChain,
    can: (permission) => requirePermission(permission, { audit }),
    log: (action, describe) => auditOnSuccess(action, describe, { audit }),
  };
  const router = express.Router();
  router.use(adminNoStore, limiters.ip, auth, createRequireStaff({ audit }), limiters.user);
  router.use(express.json({ limit: "100kb" })); // multipart is left alone for multer

  router.get("/me", deps.can("dashboard:read"), controllers.getAdminMe);
  router.get("/health", deps.can("dashboard:read"), controllers.getAdminHealth);
  router.use("/analytics", analyticsRoutes(deps));
  router.use("/users", userRoutes(deps));
  router.use(profileRoutes(deps));
  router.use(contentRoutes(deps));
  router.use(billingRoutes(deps));
  router.use("/audit", auditRoutes(deps));

  // A typo must never fall through to a public route.
  router.use(() => {
    throw new HttpError(404, "Not found", "NOT_FOUND");
  });
  return router;
};

export default createAdminRouter();
