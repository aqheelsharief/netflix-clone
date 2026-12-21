import express from "express";
import { env } from "../config/env.js";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import noStore from "../middleware/noStore.js";
import devOnly from "../middleware/devOnly.js";
import { billingLimiters as defaultLimiters } from "../middleware/billingLimiters.js";
import { lazySimulate } from "../services/billing/container.js";
import { createSimulateController } from "../controllers/billingSimulateController.js";
import { simulatePayBody, simulateRenewalBody, simulateEmptyBody, simulateAdvanceBody } from "../validators/billingSchemas.js";

/*
| /api/billing/simulate/*   DEV ONLY (simulated gateway, never production).
| Two locks: app.js mounts this router only when simulateAllowed(env), AND every route passes devOnly (404 otherwise).
| Chain: protect -> simulate limiter -> devOnly -> noStore -> validate -> handler. Strict bodies: ids are refused.
*/
export const createSimulateRouter = ({ sim = lazySimulate, auth = protect, limiters = defaultLimiters, envSource = env } = {}) => {
  const router = express.Router();
  const guard = [auth, limiters.simulate, devOnly(envSource), noStore];
  const c = createSimulateController({ sim });

  router.post("/pay", ...guard, validate(simulatePayBody), c.pay);
  router.post("/renewal", ...guard, validate(simulateRenewalBody), c.renewal);
  router.post("/cancel", ...guard, validate(simulateEmptyBody), c.cancel);
  router.post("/halt", ...guard, validate(simulateEmptyBody), c.halt);
  router.post("/advance", ...guard, validate(simulateAdvanceBody), c.advance);

  return router;
};

export default createSimulateRouter;
