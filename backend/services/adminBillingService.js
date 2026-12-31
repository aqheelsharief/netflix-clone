// Admin billing: read-only for money. The only writes are edits to the three fixed plans.
import Plan from "../models/Plan.js";
import Subscription from "../models/Subscription.js";
import Payment from "../models/Payment.js";
import User from "../models/User.js";
import { batched } from "../utils/batched.js";
import HttpError from "../utils/HttpError.js";
import { env } from "../config/env.js";
import { PLAN_CODES, PAYMENT_STATUS, SUBSCRIPTION_STATUS } from "../config/constants.js";
import { parseListQuery, buildListResponse } from "../utils/listQuery.js";
import { planAdminView, subscriptionAdminView, paymentAdminView } from "../utils/serializers/admin.js";
import { planService } from "./planService.js";
import { getProvider } from "./billing/providers/index.js";
import { auditService } from "./auditService.js";

export const PAYMENT_SPEC = Object.freeze({
  sortable: ["createdAt", "amountPaise", "capturedAt"],
  defaultSort: "createdAt:desc",
  searchFields: ["receiptNumber"],
  filters: { status: Object.values(PAYMENT_STATUS), planCode: Object.values(PLAN_CODES), userId: "id" },
  dateField: "createdAt",
});
export const SUBSCRIPTION_SPEC = Object.freeze({
  sortable: ["createdAt", "currentPeriodEnd"],
  defaultSort: "createdAt:desc",
  filters: { status: Object.values(SUBSCRIPTION_STATUS), planCode: Object.values(PLAN_CODES), userId: "id" },
  dateField: "createdAt",
});

const EDITABLE = ["name", "pricePaise", "maxStreams", "maxQuality", "features"]; // code and rank are fixed

export const createAdminBillingService = ({
  plans = planService,
  planModel = Plan,
  subscriptions = Subscription,
  payments = Payment,
  provider = getProvider,
  mode = () => env.PAYMENT_MODE,
  audit = auditService,
  users = User,
} = {}) => {
  const listPlans = async () => {
    const rows = await planModel.find({}).sort({ rank: 1 }).lean();
    const counts = await Promise.all(rows.map((p) => subscriptions.countDocuments({ planCode: p.code, isLive: true })));
    return rows.map((p, i) => ({ ...planAdminView(p), subscriberCount: counts[i] }));
  };

  // Name and email only, fetched once per page. No populated documents, so no hash can ride along.
  const ownersOf = async (rows) => {
    const found = await users.find({ _id: { $in: rows.map((r) => r.userId) } }).select("name email").lean();
    return new Map(found.map((u) => [String(u._id), { id: String(u._id), name: u.name, email: u.email }]));
  };
  const withOwners = async (rows) => {
    const owners = await ownersOf(rows);
    return rows.map((r) => ({ ...r, owner: owners.get(String(r.userId)) ?? null }));
  };

  const updatePlan = async (actor, code, patch = {}) => {
    const current = await plans.getPlanByCode(code, { includeInactive: true });
    const changes = Object.fromEntries(EDITABLE.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]));
    if (!Object.keys(changes).length) throw new HttpError(400, "Nothing to change", "VALIDATION_ERROR");
    const next = { code: current.code, rank: current.rank, active: current.active, features: current.features ?? [] };
    for (const k of EDITABLE) next[k] = changes[k] ?? current[k];

    const priceChanged = next.pricePaise !== current.pricePaise;
    // Razorpay plans cannot be edited. A new price needs a new gateway plan, or checkout would charge the OLD amount.
    // Created first: if the gateway refuses, nothing is saved. Existing subscribers stay on their old gateway plan.
    let gatewayPlanId = null;
    if (priceChanged && mode() === "razorpay") {
      if (!Number.isInteger(next.pricePaise) || next.pricePaise < 100) {
        throw new HttpError(400, "Price must be at least Rs 1", "VALIDATION_ERROR", { fields: { pricePaise: "Too low" } });
      }
      try {
        gatewayPlanId = (await provider().ensurePlan({ code: next.code, name: next.name, pricePaise: next.pricePaise })).providerPlanId;
      } catch (error) {
        console.warn(`[admin-billing] gateway plan creation failed: ${error.message}`);
        throw new HttpError(502, "The payment gateway did not accept the new price. Nothing was changed.", "PAYMENT_PROVIDER_ERROR");
      }
    }
    let saved = await plans.upsertPlan(next);
    if (gatewayPlanId) {
      await planModel.updateOne({ code: next.code }, { $set: { razorpayPlanId: gatewayPlanId } });
      saved = { ...saved, razorpayPlanId: gatewayPlanId };
    }
    await audit.record({
      actor, action: "plan.update", targetType: "plan", targetId: current.code, targetLabel: saved.name,
      meta: { from: Object.fromEntries(Object.keys(changes).map((k) => [k, current[k]])), to: changes, newGatewayPlan: Boolean(gatewayPlanId) },
    });
    return planAdminView(saved);
  };

  const setPlanActive = async (actor, code, active) => {
    const plan = await plans.setPlanActive(code, active);
    await audit.record({ actor, action: active ? "plan.activate" : "plan.deactivate", targetType: "plan", targetId: plan.code, targetLabel: plan.name });
    return planAdminView(plan);
  };

  const listOf = (model, spec, view) => async (query) => {
    const { filter, sort, skip, limit, page } = parseListQuery(query, spec);
    const [rows, total] = await Promise.all([model.find(filter).sort(sort).skip(skip).limit(limit).lean(), model.countDocuments(filter)]);
    const owned = await withOwners(rows);
    return buildListResponse(owned.map((r) => ({ ...view(r), user: r.owner })), total, page, limit);
  };

  const getUserBilling = async (userId) => {
    const [subs, pays] = await Promise.all([
      subscriptions.find({ userId }).sort({ createdAt: -1 }).limit(10).lean(),
      payments.find({ userId }).sort({ createdAt: -1 }).limit(20).lean(),
    ]);
    return { subscriptions: subs.map(subscriptionAdminView), payments: pays.map(paymentAdminView) };
  };

  const exportPayments = async (query) => {
    const { filter, sort } = parseListQuery(query, PAYMENT_SPEC);
    return { total: await payments.countDocuments(filter), cursor: batched(payments.find(filter).sort(sort).lean().cursor(), withOwners) };
  };

  return {
    listPlans, updatePlan, setPlanActive, getUserBilling, exportPayments,
    listSubscriptions: listOf(subscriptions, SUBSCRIPTION_SPEC, subscriptionAdminView),
    listPayments: listOf(payments, PAYMENT_SPEC, paymentAdminView),
  };
};

export const adminBillingService = createAdminBillingService();
