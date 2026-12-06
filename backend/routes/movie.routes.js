import express from "express";

import {
  createMovie,
  getMovies,
  getMovie,
  updateMovie,
  deleteMovie,
} from "../controllers/movie.controller.js";

import protect, { requireAdmin } from "../middleware/auth.middleware.js";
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

router.post(
  "/",
  protect,
  requireAdmin,
  upload.single("video"),
  verifyVideoUpload,
  createMovie,
);

router.patch(
  "/:movieId",
  protect,
  requireAdmin,
  validateObjectId("movieId"),
  upload.single("video"),
  verifyVideoUpload,
  updateMovie,
);

router.delete(
  "/:movieId",
  protect,
  requireAdmin,
  validateObjectId("movieId"),
  deleteMovie,
);

export default router;
