// Usage:  npm run billing:seed-plans
// Idempotent: upserts the three plans by code, never deletes. Safe to run as often as you like.
//
// PAYMENT_MODE=razorpay also needs a Razorpay plan id per plan (Razorpay plans cannot be edited):
//  - id already stored and price unchanged: skipped
//  - price changed: a new Razorpay plan is created and the id overwritten
// That part arrives with the payment providers (doc 2, stage 4). Until then razorpay mode seeds the
// local plans and prints a notice.
import "dotenv/config";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { PLAN_SEED } from "../config/plans.js";
import Plan from "../models/Plan.js";

export const seedPlans = async ({ planModel = Plan, getProvider = null, log = console.log } = {}) => {
  const results = [];
  for (const seed of PLAN_SEED) {
    const existing = await planModel.findOne({ code: seed.code }).lean();
    // Keep the stored Razorpay id and the `active` switch an admin may have set. Everything else comes from the seed.
    const fields = { ...seed, currency: "INR", ...(existing ? { active: existing.active } : { active: true }) };
    let razorpayPlanId = existing?.razorpayPlanId;

    if (getProvider) {
      const needsNew = !razorpayPlanId || existing?.pricePaise !== seed.pricePaise;
      if (needsNew) {
        const provider = await getProvider();
        const created = await provider.ensurePlan({ ...seed });
        razorpayPlanId = created.providerPlanId;
      }
    }
    if (razorpayPlanId) fields.razorpayPlanId = razorpayPlanId;

    await planModel.updateOne({ code: seed.code }, { $set: fields }, { upsert: true });
    results.push({ code: seed.code, created: !existing, pricePaise: seed.pricePaise });
  }
  for (const r of results) log(`${r.created ? "created" : "updated"} plan ${r.code} (Rs ${r.pricePaise / 100})`);
  return results;
};

// Only run when started from the command line (tests import seedPlans without side effects).
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  await mongoose.connect(env.MONGO_URI);
  try {
    let getProvider = null;
    if (env.PAYMENT_MODE === "razorpay") {
      try {
        const mod = await import("../services/billing/providers/index.js");
        getProvider = async () => mod.getProvider();
      } catch {
        console.warn("[seed] Razorpay provider is not built yet (stage 4): local plans only, no Razorpay plan ids.");
      }
    }
    await seedPlans({ getProvider });
    console.log(`Done. ${await Plan.countDocuments()} plans in the database.`);
  } finally {
    await mongoose.disconnect();
  }
}
