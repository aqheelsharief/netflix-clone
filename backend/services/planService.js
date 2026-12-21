import { z } from "zod";
import Plan from "../models/Plan.js";
import HttpError from "../utils/HttpError.js";
import { PLAN_CODES, QUALITY_LADDER } from "../config/constants.js";

/*
| Plan rules. Talks to a tiny store interface so tests run on an in-memory fake (no MongoDB).
| Task 6 (admin) will call upsertPlan / setPlanActive, so it never touches billing internals.
|
| Rule: editing a plan never changes existing subscriptions (they keep priceSnapshotPaise).
*/
export const mongoPlanStore = {
  list: ({ activeOnly } = {}) => Plan.find(activeOnly ? { active: true } : {}).sort({ rank: 1 }).lean(),
  findByCode: (code) => Plan.findOne({ code }).lean(),
  upsertByCode: (code, fields) =>
    Plan.findOneAndUpdate({ code }, { $set: fields }, { upsert: true, new: true, runValidators: true, lean: true }),
  setActive: (code, active) => Plan.findOneAndUpdate({ code }, { $set: { active } }, { new: true, lean: true }),
};

const integer = (name, { min, max }) =>
  z
    .number({ error: `${name} must be a number` })
    .int(`${name} must be a whole number`)
    .min(min, `${name} must be at least ${min}`)
    .max(max ?? Number.MAX_SAFE_INTEGER, `${name} must be at most ${max}`);

export const planInputSchema = z.object({
  code: z.enum(Object.values(PLAN_CODES), { error: "Unknown plan code" }),
  name: z.string().trim().min(1, "name is required").max(40),
  pricePaise: integer("pricePaise", { min: 0 }),
  maxStreams: integer("maxStreams", { min: 1, max: 10 }),
  maxQuality: z.number().refine((q) => QUALITY_LADDER.includes(q), "maxQuality must be 480, 720 or 1080"),
  rank: integer("rank", { min: 1, max: 100 }),
  features: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  active: z.boolean().default(true),
});

const toValidationError = (error) =>
  new HttpError(400, "Invalid plan", "VALIDATION_ERROR", {
    fields: Object.fromEntries(error.issues.map((i) => [i.path.join(".") || "plan", i.message])),
  });

export const createPlanService = ({ planStore = mongoPlanStore } = {}) => ({
  // Public pricing list, cheapest tier first.
  listActivePlans: () => planStore.list({ activeOnly: true }),

  async getPlanByCode(code, { includeInactive = false } = {}) {
    const plan = typeof code === "string" ? await planStore.findByCode(code.trim().toLowerCase()) : null;
    if (!plan || (!plan.active && !includeInactive)) {
      throw new HttpError(404, "Plan not found", "PLAN_NOT_FOUND");
    }
    return plan;
  },

  // -1, 0 or 1 by rank. Upgrade vs downgrade is decided only by this, never by price.
  comparePlans: (a, b) => Math.sign(a.rank - b.rank),

  async upsertPlan(input) {
    const parsed = planInputSchema.safeParse(input);
    if (!parsed.success) throw toValidationError(parsed.error);
    const { code, ...fields } = parsed.data;
    return planStore.upsertByCode(code, fields);
  },

  async setPlanActive(code, active) {
    if (typeof active !== "boolean") throw new HttpError(400, "active must be true or false", "VALIDATION_ERROR");
    const plan = await planStore.setActive(String(code).trim().toLowerCase(), active);
    if (!plan) throw new HttpError(404, "Plan not found", "PLAN_NOT_FOUND");
    return plan;
  },
});

// Default instance wired to MongoDB.
export const planService = createPlanService();
