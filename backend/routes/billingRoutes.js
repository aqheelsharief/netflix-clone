import express from "express";
import { env } from "../config/env.js";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import noStore from "../middleware/noStore.js";
import { billingLimiters as defaultLimiters } from "../middleware/billingLimiters.js";
import { planService as defaultPlanService } from "../services/planService.js";
import { publicPlan } from "../services/billing/serializers.js";
import { lazyBilling, lazyGetStreams } from "../services/billing/container.js";
import { createBillingController } from "../controllers/billing.controller.js";
import {
  subscribeBody, verifyBody, upgradeBody, downgradeBody, upgradeQuoteQuery, paymentsQuery, paymentIdParam,
} from "../validators/billingSchemas.js";

/*
| /api/billing/*  (everything except the webhook, which needs the raw body: see billingWebhookRoute.js)
| Chain on authenticated routes is always: protect -> limiter -> validate -> controller.
| The dev-only simulate routes live in billingSimulateRoutes.js and are mounted separately (see app.js).
*/
export const buildBillingConfig = (e = env) => ({
  mode: e.PAYMENT_MODE,
  // Key ID only, and only for real Razorpay. Never the secret.
  razorpayKeyId: e.PAYMENT_MODE === "razorpay" && e.RAZORPAY_KEY_ID ? e.RAZORPAY_KEY_ID : null,
  currency: "INR",
  leaseHeartbeatSeconds: e.LEASE_HEARTBEAT_SECONDS,
  leaseTtlSeconds: e.LEASE_TTL_SECONDS,
  graceDays: e.BILLING_GRACE_DAYS,
  simulateEnabled: e.PAYMENT_MODE === "simulated" && !e.isProduction,
});

export const createBillingRouter = ({
  planService = defaultPlanService,
  envSource = env,
  billing = lazyBilling,
  getStreams = lazyGetStreams,
  auth = protect,
  limiters = defaultLimiters,
} = {}) => {
  const router = express.Router();
  const c = createBillingController({ billing, getStreams });
  const L = limiters;

  // ---- public ----
  router.get("/config", L.publicRead, (req, res) => {
    res.set("Cache-Control", "public, max-age=60");
    res.json({ success: true, config: buildBillingConfig(envSource) });
  });

  router.get("/plans", L.publicRead, async (req, res, next) => {
    try {
      const plans = await planService.listActivePlans();
      const sorted = [...plans].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
      res.set("Cache-Control", "public, max-age=60");
      res.json({ success: true, plans: sorted.map(publicPlan) });
    } catch (err) {
      next(err);
    }
  });

  // ---- logged in: reads (never cached) ----
  router.get("/me", auth, L.billingRead, noStore, c.me);
  router.get("/upgrade-quote", auth, L.billingRead, noStore, validate(upgradeQuoteQuery, "query"), c.upgradeQuote);
  router.get("/streams", auth, L.billingRead, noStore, c.streams);
  router.get("/payments", auth, L.billingRead, noStore, validate(paymentsQuery, "query"), c.payments);
  router.get("/payments/:paymentId/receipt", auth, L.billingRead, noStore, validate(paymentIdParam, "params"), c.receipt);

  // ---- logged in: changes ----
  router.post("/subscribe", auth, L.billingWrite, noStore, validate(subscribeBody), c.subscribe);
  router.post("/verify", auth, L.billingVerify, noStore, validate(verifyBody), c.verify);
  router.post("/cancel", auth, L.billingWrite, noStore, c.cancel);
  router.post("/undo-cancel", auth, L.billingWrite, noStore, c.undoCancel);
  router.post("/upgrade", auth, L.billingWrite, noStore, validate(upgradeBody), c.upgrade);
  router.post("/downgrade", auth, L.billingWrite, noStore, validate(downgradeBody), c.downgrade);
  router.delete("/downgrade", auth, L.billingWrite, noStore, c.cancelDowngrade);

  return router;
};

export default createBillingRouter();
