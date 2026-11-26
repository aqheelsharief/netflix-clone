import express from "express";
import { getContinueWatching, removeFromContinueWatching } from "../controllers/progress.controller.js";
import protect from "../middleware/auth.middleware.js";
import validateObjectId from "../middleware/validateObjectId.js";

const router = express.Router();

router.use(protect);

// GET    /api/continue-watching?profileId=...
router.get("/", getContinueWatching);

// DELETE /api/continue-watching/:contentId?profileId=...&contentType=movie
router.delete("/:contentId", validateObjectId("contentId"), removeFromContinueWatching);

export default router;
