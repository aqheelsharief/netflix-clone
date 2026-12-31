// Read-only for money. The only writes edit the three fixed plans.
import { adminBillingService } from "../../services/adminBillingService.js";
import { actorOf, item, items } from "./respond.js";

export const createBillingAdminController = ({ billing = adminBillingService } = {}) => ({
  async listPlans(req, res) {
    items(res, await billing.listPlans());
  },
  async updatePlan(req, res) {
    item(res, await billing.updatePlan(actorOf(req), req.params.code, req.body), { message: "Plan saved" });
  },
  async setPlanActive(req, res) {
    item(res, await billing.setPlanActive(actorOf(req), req.params.code, req.body.isActive), { message: "Plan saved" });
  },
  async listSubscriptions(req, res) {
    res.json(await billing.listSubscriptions(req.query));
  },
  async listPayments(req, res) {
    res.json(await billing.listPayments(req.query));
  },
});
