import test from "node:test";
import assert from "node:assert/strict";
import { createAdminUserService } from "../services/adminUserService.js";
import { createAdminContentService } from "../services/adminContentService.js";
import { createAdminBillingService } from "../services/adminBillingService.js";
import { createAuditService } from "../services/auditService.js";
import { fakeModel } from "./fakeDb.js";

const code = (expected) => (error) => error.code === expected;
const hex = (n) => String(n).padStart(24, "0");

const audit = () => {
  const rows = [];
  return { rows, record: async (row) => rows.push(row) };
};

const userSetup = () => {
  const make = (n, role) => ({ _id: hex(n), role, email: `${role}@x.y`, isActive: true, password: "hash", async save() {} });
  const people = [make(1, "superadmin"), make(2, "admin"), make(3, "user"), make(4, "admin")];
  const users = { findById: (id) => ({ select: async () => people.find((u) => u._id === String(id)) ?? null }) };
  const log = audit();
  const revoked = [];
  const service = createAdminUserService({ users, audit: log, revokeAll: async (id) => revoked.push(id), compare: async (p) => p === "right" });
  const actor = (n) => ({ id: hex(n), role: people[n - 1].role });
  return { service, people, log, revoked, actor };
};

test("deactivating signs the user out and is audited; self and equal rank are refused", async () => {
  const { service, people, log, revoked, actor } = userSetup();
  await service.setActive(actor(2), hex(3), false, "spam");
  assert.equal(people[2].isActive, false);
  assert.deepEqual(revoked, [hex(3)]);
  assert.equal(log.rows[0].action, "user.deactivate");
  await assert.rejects(service.setActive(actor(2), hex(2), false), code("CANNOT_MODIFY_SELF"));
  await assert.rejects(service.setActive(actor(2), hex(4), false), code("RANK_TOO_LOW"));
});

test("role change needs a superadmin and their password", async () => {
  const { service, people, log, revoked, actor } = userSetup();
  await assert.rejects(service.changeRole(actor(2), hex(3), "support", "right"), code("FORBIDDEN"));
  await assert.rejects(service.changeRole(actor(1), hex(3), "support", "wrong"), code("STEP_UP_REQUIRED"));
  assert.equal(log.rows[0].result, "failure");
  await assert.rejects(service.changeRole(actor(1), hex(3), "superadmin", "right"), code("RANK_TOO_LOW"));
  await service.changeRole(actor(1), hex(3), "support", "right");
  assert.equal(people[2].role, "support");
  assert.deepEqual(revoked, [hex(3)]);
  assert.deepEqual(log.rows.at(-1).meta, { from: "user", to: "support" });
});

test("bulk: one bad id does not stop the rest; roles and limits are enforced", async () => {
  const docs = [1, 2].map((n) => ({ _id: hex(n), title: `M${n}`, isPublished: false, async save() {} }));
  const log = audit();
  const service = createAdminContentService({
    models: { Movie: fakeModel(docs) }, audit: log, invalidation: { onCatalogChanged() {} },
  });
  const admin = { id: hex(9), role: "admin" };
  const out = await service.bulk(admin, { type: "movie", action: "unpublish", ids: [hex(1), hex(7), hex(2)] });
  assert.equal(out.okCount, 2);
  assert.equal(out.results[1].code, "NOT_FOUND");
  assert.equal(log.rows[0].result, "partial");
  await assert.rejects(service.bulk({ ...admin, role: "support" }, { type: "movie", action: "publish", ids: [hex(1)] }), code("FORBIDDEN"));
  const many = Array.from({ length: 101 }, (_, i) => hex(i + 1));
  await assert.rejects(service.bulk(admin, { type: "movie", action: "publish", ids: many }), code("BULK_TOO_MANY"));
  await assert.rejects(service.bulk(admin, { type: "season", action: "delete", ids: [hex(1)] }), code("VALIDATION_ERROR"));
});

const billingSetup = ({ mode = "razorpay", gatewayFails = false } = {}) => {
  const plan = { code: "basic", name: "Basic", pricePaise: 14900, maxStreams: 1, maxQuality: 480, rank: 1, active: true, razorpayPlanId: "plan_old123456" };
  const calls = [];
  const service = createAdminBillingService({
    plans: {
      getPlanByCode: async () => plan,
      upsertPlan: async (next) => { calls.push("save"); return { ...plan, ...next }; },
    },
    planModel: { updateOne: async (_f, u) => calls.push(u.$set.razorpayPlanId) },
    provider: () => ({ ensurePlan: async () => { if (gatewayFails) throw new Error("down"); calls.push("gateway"); return { providerPlanId: "plan_new654321" }; } }),
    mode: () => mode,
    audit: audit(),
  });
  return { service, calls };
};

test("a new price creates a new gateway plan first; a gateway failure saves nothing", async () => {
  const ok = billingSetup();
  const view = await ok.service.updatePlan({ id: hex(9) }, "basic", { pricePaise: 19900 });
  assert.deepEqual(ok.calls, ["gateway", "save", "plan_new654321"]);
  assert.equal(view.gatewayPlanRef, "...654321");

  const failed = billingSetup({ gatewayFails: true });
  await assert.rejects(failed.service.updatePlan({ id: hex(9) }, "basic", { pricePaise: 19900 }), code("PAYMENT_PROVIDER_ERROR"));
  assert.deepEqual(failed.calls, []);

  const rename = billingSetup();
  await rename.service.updatePlan({ id: hex(9) }, "basic", { name: "Basic+", code: "premium", rank: 3 });
  assert.deepEqual(rename.calls, ["save"]);
});

test("a failed audit write is counted, not thrown; refused requests are throttled", async () => {
  let clock = 0;
  const rows = [];
  const actor = { id: hex(1), role: "support" };
  const broken = createAuditService({ model: { create: async () => { throw new Error("db"); } }, log: { error() {} } });
  assert.equal(await broken.record({ actor, action: "user.note" }), false);
  assert.equal(broken.failureCount(), 1);
  const service = createAuditService({ model: { create: async (r) => rows.push(r) }, now: () => clock });
  for (let i = 0; i < 3; i += 1) await service.recordDenied({ actor, required: "users:write", route: "PATCH /users/:id" });
  clock = 60001;
  await service.recordDenied({ actor, required: "users:write", route: "PATCH /users/:id" });
  assert.equal(rows.length, 2);
});
