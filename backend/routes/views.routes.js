import express from "express";
import { recordView, viewSchema } from "../controllers/view.controller.js";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import { progressLimiter } from "../middleware/rateLimit.middleware.js";

const router = express.Router();

// POST /api/views   body { profileId, contentType, contentId }
router.post("/", protect, progressLimiter, validate(viewSchema), recordView);

export default router;
