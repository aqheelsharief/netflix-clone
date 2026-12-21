import express from "express";
import { mintStreamToken, mintSchema, streamVideo, heartbeat, release } from "../controllers/stream.controller.js";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import validateObjectId from "../middleware/validateObjectId.js";
import noStore from "../middleware/noStore.js";
import { streamTokenLimiter } from "../middleware/rateLimit.middleware.js";
import { billingLimiters } from "../middleware/billingLimiters.js";
import { leaseBody, leaseReleaseBody } from "../validators/billingSchemas.js";

// Factory so request-level tests can inject fakes. The default export below is what the app mounts.
export const createStreamRouter = ({
  auth = protect,
  limiters = { token: streamTokenLimiter, heartbeat: billingLimiters.leaseHeartbeat, release: billingLimiters.leaseRelease },
  controller = { mintStreamToken, heartbeat, release, streamVideo },
} = {}) => {
  const router = express.Router();

  // Logged in: ask for a video URL (takes a stream slot).
  router.post("/token", auth, limiters.token, validate(mintSchema), noStore, controller.mintStreamToken);

  // Logged in: the player pings every ~30 s while playing; the release call is best effort (the lease also expires by itself).
  router.post("/lease/heartbeat", auth, limiters.heartbeat, validate(leaseBody), noStore, controller.heartbeat);
  router.post("/lease/release", auth, limiters.release, validate(leaseReleaseBody), noStore, controller.release);

  // NOT behind protect: a <video> tag cannot send headers. The signed ?t= token is the credential
  // (plus a live stream lease). (Express answers HEAD with this same handler.) No rate limit: one play makes
  // many Range requests.
  router.get("/:id", validateObjectId("id"), controller.streamVideo);

  return router;
};

export default createStreamRouter();
