import express from "express";
import validate from "../middleware/validate.js";
import { securityLimiter } from "../middleware/rateLimit.middleware.js";
import { revokeFromLink, revokeSchema } from "../controllers/security.controller.js";

const router = express.Router();

// Public: "This wasn't me" link target (the frontend page POSTs here).
router.post("/revoke", securityLimiter, validate(revokeSchema), revokeFromLink);

export default router;
