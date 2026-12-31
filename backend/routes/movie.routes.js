import express from "express";

import {
  createMovie,
  getMovies,
  getMovie,
  updateMovie,
  deleteMovie,
} from "../controllers/movie.controller.js";

import protect from "../middleware/auth.middleware.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { auditOnSuccess } from "../middleware/auditOnSuccess.js";
import { adminApiLimiters } from "../middleware/rateLimit.middleware.js";
import { movieTarget } from "./auditTargets.js";
import upload, { verifyVideoUpload } from "../middleware/upload.middleware.js";
import validateObjectId from "../middleware/validateObjectId.js";
import optionalProfile from "../middleware/optionalProfile.middleware.js";

const router = express.Router();

/*
|--------------------------------------------------------------------------
| PUBLIC
|--------------------------------------------------------------------------
*/

// S44: with ?profileId= the caller must be logged in and own that profile (req.profile is then set for the
// maturity filter, applied in the controller in stage 3). Without it nothing changes.
router.get("/", optionalProfile, getMovies);
router.get("/:movieId", validateObjectId("movieId"), optionalProfile, getMovie);

/*
|--------------------------------------------------------------------------
| ADMIN ONLY
|--------------------------------------------------------------------------
| Order matters: check the user and the ID BEFORE multer stores any file.
*/

const write = [requirePermission("content:write"), adminApiLimiters.write];
const remove = [requirePermission("content:delete"), adminApiLimiters.write];

router.post(
  "/",
  protect,
  ...write,
  auditOnSuccess("movie.create", movieTarget),
  upload.single("video"),
  verifyVideoUpload,
  createMovie,
);

router.patch(
  "/:movieId",
  protect,
  ...write,
  validateObjectId("movieId"),
  auditOnSuccess("movie.update", movieTarget),
  upload.single("video"),
  verifyVideoUpload,
  updateMovie,
);

router.delete(
  "/:movieId",
  protect,
  ...remove,
  validateObjectId("movieId"),
  auditOnSuccess("movie.delete", movieTarget),
  deleteMovie,
);

export default router;
