import express from "express";
import { getHome, getPage, getSimilar, search } from "../controllers/recommendation.controller.js";
import protect from "../middleware/auth.middleware.js";
import { withOwnedProfile } from "../middleware/ownedProfile.middleware.js";
import noStore from "../middleware/noStore.js";
import { recommendationLimiter } from "../middleware/rateLimit.middleware.js";
import validate from "../middleware/validate.js";
import { homeQuery, pageQuery, searchQuery, similarParams, similarQuery } from "../validators/recommendation.schema.js";

const router = express.Router();

// login -> profile belongs to this user -> no browser caching -> per-user rate limit (set once per router).
router.use(protect, withOwnedProfile, noStore, recommendationLimiter);

// Static paths FIRST: the bare "/" must never swallow them.
router.get("/home", validate(homeQuery, "query"), getHome);
router.get("/search", validate(searchQuery, "query"), search);
router.get("/similar/:id", validate(similarParams, "params"), validate(similarQuery, "query"), getSimilar);
router.get("/", validate(pageQuery, "query"), getPage);

export default router;
