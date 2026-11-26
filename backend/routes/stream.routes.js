import express from "express";
import { mintStreamToken, mintSchema, streamVideo } from "../controllers/stream.controller.js";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import validateObjectId from "../middleware/validateObjectId.js";
import { streamTokenLimiter } from "../middleware/rateLimit.middleware.js";

const router = express.Router();

// Logged in: ask for a video URL.
router.post("/token", protect, streamTokenLimiter, validate(mintSchema), mintStreamToken);

// NOT behind protect: a <video> tag cannot send headers. The signed ?t= token is the credential.
// (Express answers HEAD with this same handler.) No rate limit: one play makes many Range requests.
router.get("/:id", validateObjectId("id"), streamVideo);

export default router;
