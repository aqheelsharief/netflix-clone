import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { redactDetails } from "../utils/redact.js";
import { parseListQuery } from "../utils/listQuery.js";
import { parseDateRange } from "../utils/dateRange.js";
import { csvEscape, csvRow, streamCsv } from "../utils/csv.js";
import { findForbiddenKeys } from "../utils/forbiddenKeys.js";
import * as views from "../utils/serializers/admin.js";
import { getAdminEnvProblems } from "../config/env.js";

const code = (expected) => (error) => error.code === expected;

test("redact drops secrets, limits size and depth", () => {
  const out = redactDetails({ password: "x", nested: { token: "x", ok: 1, ip: "1.1.1.1" }, long: "a".repeat(500) });
  assert.deepEqual(out.nested, { ok: 1 });
  assert.equal(out.password, undefined);
  assert.equal(out.long.length, 203);
  assert.deepEqual(redactDetails({ a: Array(100).fill("b".repeat(100)) }), { truncated: true });
  const loop = {};
  loop.self = loop;
  assert.deepEqual(redactDetails(loop), { self: "[circular]" });
});

test("list query only lets whitelisted things through", () => {
  const spec = { sortable: ["title"], defaultSort: "title:asc", searchFields: ["title"], filters: { isPublished: "bool", role: ["user"] } };
  const out = parseListQuery({ q: "a.b", isPublished: "false", unknown: "x", limit: "5000", sort: "-title" }, spec);
  assert.deepEqual(out.filter, { isPublished: false, $or: [{ title: { $regex: "a\\.b", $options: "i" } }] });
  assert.equal(out.limit, 100);
  assert.deepEqual(out.sort, { title: -1, _id: -1 });
  for (const query of [{ sort: "password" }, { q: ["a", "b"] }, { role: { $ne: "user" } }, { role: "admin" }, { isPublished: "yes" }]) {
    assert.throws(() => parseListQuery(query, spec), code("VALIDATION_ERROR"), JSON.stringify(query));
  }
});

test("date ranges follow the zone's calendar", () => {
  const now = new Date("2026-12-31T20:00:00Z"); // already 1 January in India
  const r = parseDateRange({ range: "7d" }, now, "Asia/Kolkata");
  assert.equal(r.to, "2027-01-01");
  assert.equal(r.from, "2026-12-26");
  assert.equal(r.end.toISOString(), "2027-01-01T18:30:00.000Z");
  assert.equal(parseDateRange({ range: "90d" }, now, "UTC").bucket, "day");
  assert.equal(parseDateRange({ range: "12m" }, now, "UTC").bucket, "week");
  assert.throws(() => parseDateRange({ from: "2020-01-01", to: "2026-01-01" }, now, "UTC"), code("RANGE_TOO_LARGE"));
  for (const query of [{ from: "2026-02-30" }, { from: "2026-05-02", to: "2026-05-01" }, { range: "constructor" }]) {
    assert.throws(() => parseDateRange(query, now, "UTC"), code("VALIDATION_ERROR"), JSON.stringify(query));
  }
});

test("CSV cells cannot run as Excel formulas", () => {
  for (const bad of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\tx"]) assert.ok(csvEscape(bad).startsWith("'"), bad);
  assert.equal(csvEscape(-5), "-5");
  assert.equal(csvRow(['say "hi"', "a,b", null]), '"say ""hi""","a,b",\r\n');
});

test("CSV export streams rows and refuses oversized ones before sending headers", async () => {
  const res = new PassThrough();
  const headers = {};
  res.setHeader = (k, v) => (headers[k] = v);
  const chunks = [];
  res.on("data", (c) => chunks.push(c));
  async function* cursor() { yield { name: "a" }; yield { name: "=b" }; }
  const rows = await streamCsv({ res, filename: "x.csv", columns: [{ key: "name", header: "Name" }], cursor: cursor(), total: 2 });
  assert.equal(rows, 2);
  assert.equal(Buffer.concat(chunks).toString(), "\uFEFFName\r\na\r\n'=b\r\n");
  await assert.rejects(streamCsv({ res: {}, filename: "x.csv", columns: [], cursor: cursor(), total: 3, maxRows: 2 }), code("EXPORT_TOO_LARGE"));
});

test("no admin serializer lets a secret out", () => {
  const SECRET = "LEAKED";
  const keys = ["password", "passwordHash", "salt", "token", "jwt", "secret", "sid", "ip", "fingerprint", "signature", "videoUrl"];
  const doc = { _id: "1", ...Object.fromEntries(keys.map((k) => [k, SECRET])) };
  for (const [name, view] of Object.entries(views)) {
    const out = view(doc);
    assert.deepEqual(findForbiddenKeys(out), [], name);
    assert.ok(!JSON.stringify(out).includes(SECRET), name);
  }
  assert.equal(views.movieAdminView(doc).hasVideo, true);
  assert.deepEqual(findForbiddenKeys({ a: [{ password: 1 }] }), ["a.0.password"]);
});

test("production needs CLIENT_URL and a real time zone", (t) => {
  const old = { ...process.env };
  t.after(() => (process.env = old));
  Object.assign(process.env, { NODE_ENV: "production", CLIENT_URL: "*", ANALYTICS_TZ: "Nope/Zone" });
  assert.equal(getAdminEnvProblems().length, 2);
  Object.assign(process.env, { CLIENT_URL: "https://app.example.com", ANALYTICS_TZ: "Asia/Kolkata" });
  assert.deepEqual(getAdminEnvProblems(), []);
});
