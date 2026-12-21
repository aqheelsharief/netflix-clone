import test from "node:test";
import assert from "node:assert/strict";
import { PLAN_SEED } from "../config/plans.js";
import { createPlanService } from "../services/planService.js";
import { seedPlans } from "../scripts/seedPlans.js";
import { fakePlanStore, fakePlanModel } from "./helpers/billingFakes.js";

const quiet = () => {};
const seeded = () => fakePlanStore(PLAN_SEED.map((p) => ({ ...p, active: true, currency: "INR" })));

test("seed data matches doc 1 (D15): paise prices, streams, quality, rank", () => {
  assert.deepEqual(
    PLAN_SEED.map((p) => [p.code, p.pricePaise, p.maxStreams, p.maxQuality, p.rank]),
    [
      ["basic", 14900, 1, 480, 1],
      ["standard", 29900, 2, 720, 2],
      ["premium", 49900, 4, 1080, 3],
    ],
  );
  for (const p of PLAN_SEED) assert.ok(Number.isInteger(p.pricePaise), `${p.code} price is an integer`);
});

test("seedPlans: running twice leaves exactly three plans", async () => {
  const model = fakePlanModel();
  await seedPlans({ planModel: model, log: quiet });
  const second = await seedPlans({ planModel: model, log: quiet });
  assert.equal(model.rows.size, 3);
  assert.ok(second.every((r) => r.created === false));
  assert.equal(model.rows.get("standard").pricePaise, 29900);
});

test("seedPlans: keeps an admin's `active=false` and a stored Razorpay plan id", async () => {
  const model = fakePlanModel([{ code: "basic", active: false, razorpayPlanId: "plan_keep", pricePaise: 14900 }]);
  await seedPlans({ planModel: model, log: quiet });
  assert.equal(model.rows.get("basic").active, false);
  assert.equal(model.rows.get("basic").razorpayPlanId, "plan_keep");
});

test("seedPlans: razorpay id is skipped when stored and price unchanged, recreated when the price changed", async () => {
  const calls = [];
  const getProvider = async () => ({
    ensurePlan: async (plan) => {
      calls.push(plan.code);
      return { providerPlanId: `plan_new_${plan.code}` };
    },
  });
  const model = fakePlanModel([
    { code: "basic", active: true, razorpayPlanId: "plan_old_basic", pricePaise: 14900 },
    { code: "standard", active: true, razorpayPlanId: "plan_old_std", pricePaise: 19900 }, // price differs from seed
  ]);
  await seedPlans({ planModel: model, getProvider, log: quiet });
  assert.deepEqual(calls.sort(), ["premium", "standard"]);
  assert.equal(model.rows.get("basic").razorpayPlanId, "plan_old_basic");
  assert.equal(model.rows.get("standard").razorpayPlanId, "plan_new_standard");
  assert.equal(model.rows.get("premium").razorpayPlanId, "plan_new_premium");
  // a second run creates nothing
  calls.length = 0;
  await seedPlans({ planModel: model, getProvider, log: quiet });
  assert.deepEqual(calls, []);
});

test("listActivePlans: sorted by rank, inactive plans hidden", async () => {
  const store = seeded();
  await store.setActive("standard", false);
  const service = createPlanService({ planStore: store });
  assert.deepEqual((await service.listActivePlans()).map((p) => p.code), ["basic", "premium"]);
});

test("getPlanByCode: unknown, non-string and inactive throw PLAN_NOT_FOUND; includeInactive allows inactive", async () => {
  const store = seeded();
  await store.setActive("basic", false);
  const service = createPlanService({ planStore: store });
  for (const bad of ["gold", "", undefined, null, 42, { $ne: "x" }]) {
    await assert.rejects(service.getPlanByCode(bad), (e) => e.status === 404 && e.code === "PLAN_NOT_FOUND");
  }
  await assert.rejects(service.getPlanByCode("basic"), (e) => e.code === "PLAN_NOT_FOUND");
  assert.equal((await service.getPlanByCode("basic", { includeInactive: true })).code, "basic");
  assert.equal((await service.getPlanByCode("  STANDARD ")).code, "standard");
});

test("comparePlans decides by rank, never by price", () => {
  const service = createPlanService({ planStore: seeded() });
  const cheapButHigh = { rank: 3, pricePaise: 100 };
  const pricyButLow = { rank: 1, pricePaise: 99999 };
  assert.equal(service.comparePlans(cheapButHigh, pricyButLow), 1);
  assert.equal(service.comparePlans(pricyButLow, cheapButHigh), -1);
  assert.equal(service.comparePlans(pricyButLow, { rank: 1, pricePaise: 5 }), 0);
});

test("upsertPlan validates: rejects float price, bad quality, bad code, too many streams", async () => {
  const service = createPlanService({ planStore: seeded() });
  const good = { code: "basic", name: "Basic", pricePaise: 14900, maxStreams: 1, maxQuality: 480, rank: 1 };
  for (const bad of [
    { ...good, pricePaise: 149.5 },
    { ...good, pricePaise: -1 },
    { ...good, pricePaise: "149" },
    { ...good, maxQuality: 4000 },
    { ...good, code: "gold" },
    { ...good, maxStreams: 0 },
    { ...good, maxStreams: 11 },
    { ...good, name: "  " },
  ]) {
    await assert.rejects(service.upsertPlan(bad), (e) => e.status === 400 && e.code === "VALIDATION_ERROR" && Boolean(e.extra?.fields));
  }
  const saved = await service.upsertPlan({ ...good, pricePaise: 15900 });
  assert.equal(saved.pricePaise, 15900);
  assert.equal(saved.active, true);
});

test("upsertPlan strips unknown fields (cannot set razorpayPlanId or _id)", async () => {
  const store = seeded();
  const service = createPlanService({ planStore: store });
  await service.upsertPlan({
    code: "basic", name: "Basic", pricePaise: 14900, maxStreams: 1, maxQuality: 480, rank: 1,
    razorpayPlanId: "plan_hack", _id: "x",
  });
  assert.equal(store.rows.get("basic").razorpayPlanId, undefined);
  assert.equal(store.rows.get("basic")._id, undefined);
});

test("setPlanActive: toggles, rejects non-boolean, unknown code is PLAN_NOT_FOUND", async () => {
  const service = createPlanService({ planStore: seeded() });
  assert.equal((await service.setPlanActive("premium", false)).active, false);
  await assert.rejects(service.setPlanActive("premium", "no"), (e) => e.status === 400);
  await assert.rejects(service.setPlanActive("gold", true), (e) => e.code === "PLAN_NOT_FOUND");
});
