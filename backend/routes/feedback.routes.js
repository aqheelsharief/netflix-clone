import express from "express";
import { setFeedback, clearFeedback, listFeedback } from "../controllers/feedback.controller.js";
import protect from "../middleware/auth.middleware.js";
import { withOwnedProfile } from "../middleware/ownedProfile.middleware.js";
import noStore from "../middleware/noStore.js";
import { feedbackLimiter } from "../middleware/rateLimit.middleware.js";
import validate from "../middleware/validate.js";
import { feedbackBody, feedbackParams, feedbackQuery } from "../validators/recommendation.schema.js";

const router = express.Router();

// Same chain for every route, set once so no route can forget it:
// login -> profile belongs to this user -> no browser caching -> per-user rate limit.
router.use(protect, withOwnedProfile, noStore, feedbackLimiter);

// POST   /api/feedback?profileId=...                    body { contentId, contentType?, action }
router.post("/", validate(feedbackBody), setFeedback);

// DELETE /api/feedback/:contentId?profileId=...[&clear=sentiment|watched]
router.delete("/:contentId", validate(feedbackParams, "params"), validate(feedbackQuery, "query"), clearFeedback);

// GET    /api/feedback?profileId=...
router.get("/", listFeedback);

export default router;
