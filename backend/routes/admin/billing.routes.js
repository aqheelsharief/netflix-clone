// Read-only for money. The only writes edit the three fixed plans: no create, no delete, no refunds.
import express from "express";
import validate from "../../middleware/validate.js";
import * as s from "../../validators/admin.schema.js";

export const billingRoutes = ({ c, L, can }) => {
  const router = express.Router();
  const plan = validate(s.planParams, "params");
  router.get("/plans", can("plans:read"), c.listPlans);
  router.patch("/plans/:code", can("plans:write"), L.write, plan, validate(s.planUpdate), c.updatePlan);
  router.patch("/plans/:code/active", can("plans:write"), L.write, plan, validate(s.activeToggle), c.setPlanActive);
  router.get("/subscriptions", can("billing:read"), validate(s.subscriptions, "query"), c.listSubscriptions);
  router.get("/payments", can("billing:read"), validate(s.payments.list, "query"), c.listPayments);
  router.get("/payments/export.csv", can("exports:run"), L.exports, validate(s.payments.export, "query"), c.exportPayments);
  return router;
};
