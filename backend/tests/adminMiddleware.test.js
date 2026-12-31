import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { requirePermission } from "../middleware/requirePermission.js";
import { auditOnSuccess } from "../middleware/auditOnSuccess.js";
import { seriesTarget, seasonTarget } from "../routes/auditTargets.js";

const request = { user: { _id: "u1", role: "admin", email: "a@x.y" }, headers: {}, params: {}, body: {} };

test("a misspelled permission stops the boot", () => {
  assert.throws(() => requirePermission("users:delete"), /Unknown permission/);
});

const run = async (status, { action = "movie.delete", describe, record } = {}) => {
  const rows = [];
  const res = Object.assign(new EventEmitter(), { statusCode: status, locals: {}, json() {} });
  auditOnSuccess(action, describe, { audit: { record: record ?? (async (r) => rows.push(r)) } })(request, res, () => {});
  res.emit("finish");
  await new Promise((r) => setImmediate(r));
  return rows;
};

test("audit only on success, and an audit problem never escapes", async (t) => {
  t.mock.method(console, "error", () => {});
  assert.equal((await run(201)).length, 1);
  assert.equal((await run(400)).length, 0);
  assert.equal((await run(500)).length, 0);
  await run(200, { describe: () => { throw new Error("x"); } });
  await run(200, { record: async () => { throw new Error("db"); } });
  assert.equal((await run(200, { action: (req) => `series.${req.user.role}` }))[0].action, "series.admin");
});

test("audit targets name what was changed", () => {
  const res = { locals: { auditBody: { season: { id: "s9", seasonNumber: 2 } } } };
  assert.deepEqual(seasonTarget({ params: { seriesId: "x" }, series: { title: "Show" } }, res), { targetType: "season", targetId: "s9", targetLabel: "Show S2" });
  assert.equal(seriesTarget({ params: { seriesId: "abc" }, series: { title: "Show" } }, { locals: {} }).targetLabel, "Show");
});
