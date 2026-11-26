import express from "express";
import { getOneProgress, putProgress, saveSchema } from "../controllers/progress.controller.js";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import validateObjectId from "../middleware/validateObjectId.js";
import { progressLimiter } from "../middleware/rateLimit.middleware.js";

const router = express.Router();

router.use(protect, progressLimiter);

// PUT /api/progress   body { profileId, contentType, contentId, positionSec, durationSec, clientTs }
router.put("/", validate(saveSchema), putProgress);

// GET /api/progress/:contentId?profileId=...&contentType=movie
router.get("/:contentId", validateObjectId("contentId"), getOneProgress);

export default router;
