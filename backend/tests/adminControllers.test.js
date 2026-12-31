import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

process.env.JWT_SECRET ??= "a".repeat(40);
process.env.SECURITY_TOKEN_SECRET ??= "b".repeat(40);
process.env.STREAM_TOKEN_SECRET ??= "c".repeat(40);
const { createContentController } = await import("../controllers/admin/adminContent.controller.js");
const { createAnalyticsController } = await import("../controllers/admin/adminAnalytics.controller.js");
const { createExportController } = await import("../controllers/admin/adminExport.controller.js");
const { createOverview } = await import("../services/analytics/overview.js");
const { createAdminExportService, COLUMNS } = await import("../services/adminExportService.js");
const { createAdminContentService } = await import("../services/adminContentService.js");

const res = () => {
  const out = { body: null, locals: {}, json: (b) => { out.body = b; return out; } };
  return out;
};
const actor = { _id: "a1", email: "a@x.y", role: "admin" };

test("controllers hold no database access", () => {
  const dir = new URL("../controllers/admin/", import.meta.url);
  for (const file of fs.readdirSync(dir)) {
    assert.doesNotMatch(fs.readFileSync(new URL(file, dir), "utf8"), /models\/|NOT_IMPLEMENTED|console\.log/, file);
  }
});

test("export headers are exact and ordered, with no secret columns", () => {
  const headers = (name) => COLUMNS[name].map((c) => c.header).join(",");
  assert.equal(headers("users"), "ID,Name,Email,Role,Active,Plan,Subscription status,Registered at,Last login at");
  assert.equal(headers("payments"), "ID,User email,Plan,Amount (INR),Currency,Status,Mode,Failure reason,Created at");
  assert.equal(headers("audit"), "Time,Actor email,Actor role,Action,Target type,Target,Result,Summary,IP (masked)");
  assert.doesNotMatch(Object.keys(COLUMNS).map(headers).join(), /password|token|sid\b|video/i);
  assert.equal(COLUMNS.payments[3].map({ amountPaise: 14905 }), "149.05");
});

test("a refused export is not audited; an allowed one is audited before streaming", async () => {
  const rows = [];
  const service = createAdminExportService({ audit: { record: async (r) => rows.push(r) }, maxRows: () => 1 });
  const dead = { on() {}, once() {}, setHeader() { throw new Error("streamed"); } };
  await assert.rejects(service.send({ name: "users", res: dead, actor, filters: {}, total: 2, cursor: [] }), { status: 413 });
  assert.equal(rows.length, 0);
  await assert.rejects(service.send({ name: "users", res: dead, actor, filters: { role: "user" }, total: 1, cursor: [] }), /streamed/);
  assert.equal(rows[0].action, "export.users");
  assert.deepEqual(rows[0].meta, { filters: { role: "user" }, expectedRows: 1 });
});

test("views export reuses the trend rows", async () => {
  let sent;
  const controller = createExportController({
    analytics: { getViewingTrend: async () => ({ data: [{ date: "2026-12-01", views: 2, viewers: 1 }] }) },
    exporter: { send: async (args) => { sent = args; } },
  });
  await controller.exportViews({ query: {}, user: actor, headers: {}, socket: {}, get: () => "" }, res());
  assert.equal(sent.name, "views");
  assert.equal(sent.total, 1);
});

test("revenue shape is renamed and flags simulated money", async () => {
  const controller = createAnalyticsController({
    mode: () => "simulated",
    analytics: { getRevenue: async () => ({ generatedAt: "t", cached: false, data: { currency: "INR", totalPaise: 5, series: [{ date: "d", amountPaise: 5, count: 1 }], byPlan: [{ planCode: "basic", amountPaise: 5, count: 1 }] } }) },
  });
  const out = res();
  await controller.getRevenue({ query: {} }, out);
  assert.equal(out.body.data.total, 5);
  assert.equal(out.body.data.includesSimulated, true);
  assert.deepEqual(out.body.data.byPlan, [{ plan: "basic", amount: 5, count: 1 }]);
  assert.ok(out.body.range.days > 0);
});

test("one failing metric blanks its own stat card only", async () => {
  const overview = createOverview({
    log: { error() {} },
    mode: () => "razorpay",
    analytics: {
      getSummary: async () => ({ data: { totalUsers: 4, newUsers: 1, activeUsers: 2, activeNow: 1, views: 30 } }),
      getWatchlistAdds: async () => ({ data: { total: 3 } }),
      getSubscriptionMix: async () => ({ data: { byStatus: [{ status: "active", count: 2 }] } }),
      getRevenue: async () => { throw new Error("boom"); },
      getFailedPayments: async () => ({ data: { total: 0 } }),
    },
  });
  const data = await overview({ days: 30 });
  assert.equal(data.revenue, null);
  assert.deepEqual(data.errors, ["revenue"]);
  assert.deepEqual(data.subscriptions, { active: 2, pastDue: 0 });
  assert.equal(data.views.perDayAvg, 1);
});

const movieService = (movie, hasFile) => {
  const rows = [];
  const service = createAdminContentService({
    models: { Movie: { findById: async () => movie } },
    audit: { record: async (r) => rows.push(r) },
    invalidation: { onCatalogChanged() {} },
    hasVideoFile: async () => hasFile,
  });
  return { service, rows };
};
const draft = () => ({ _id: "m1", title: "T", description: "d", poster: "p", videoUrl: "/uploads/videos/x.mp4", isPublished: false, async save() {} });

test("publish is blocked for a missing file and a missing poster, in single and bulk", async () => {
  const movie = { ...draft(), poster: "" };
  const { service, rows } = movieService(movie, false);
  await assert.rejects(service.setPublished(actor, "movie", "m1", true), (e) => {
    assert.equal(e.status, 409);
    assert.equal(e.code, "PUBLISH_BLOCKED");
    return true;
  });
  assert.equal(movie.isPublished, false);
  assert.equal(rows.length, 0);
  const bulk = await service.bulk(actor, { type: "movie", action: "publish", ids: ["0123456789abcdef01234567"] });
  assert.equal(bulk.failCount, 1);
});

test("publishing twice is harmless and the second row is marked noop", async () => {
  const { service, rows } = movieService(draft(), true);
  const controller = createContentController({ content: service });
  const req = { params: { movieId: "m1" }, body: { isPublished: true }, user: actor, headers: {}, socket: {}, get: () => "" };
  await controller.setMoviePublished(req, res());
  const again = res();
  await controller.setMoviePublished(req, again);
  assert.equal(again.body.item.isPublished, true);
  assert.equal(again.body.item.videoUrl, undefined);
  assert.deepEqual(rows.map((r) => r.meta.noop), [false, true]);
});
