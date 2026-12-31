import { test } from "node:test";
import assert from "node:assert/strict";
import { readQuery, writeQuery, nextSort } from "../lib/admin/tableQuery.ts";
import { isFullAdmin, isStaff } from "../lib/roles.ts";

const spec = { sortable: ["createdAt", "name"], defaultSort: "-createdAt", filters: { role: ["user", "admin"], from: "date", to: "date" } };

test("a hand-edited URL can never produce a query the backend rejects", () => {
  const q = readQuery(new URLSearchParams("page=-2&limit=7&sort=password&role=root&from=2026-02-31&x=1"), spec);
  assert.deepEqual(q, { page: 1, limit: 20, sort: "-createdAt", q: "", filters: {} });
  assert.deepEqual(readQuery(new URLSearchParams("from=2026-12-02&to=2026-12-01"), spec).filters, { to: "2026-12-01" });
});

test("defaults stay out of the URL and real choices survive a round trip", () => {
  assert.deepEqual(writeQuery(readQuery(new URLSearchParams(""), spec), spec), {});
  const url = "role=admin&q=ann&sort=name&page=2&limit=50";
  assert.equal(new URLSearchParams(writeQuery(readQuery(new URLSearchParams(url), spec), spec)).toString(), url);
});

test("header clicks cycle ascending, descending, default", () => {
  assert.equal(nextSort("-createdAt", "name", "-createdAt"), "name");
  assert.equal(nextSort("name", "name", "-createdAt"), "-name");
  assert.equal(nextSort("-name", "name", "-createdAt"), "-createdAt");
  assert.equal(nextSort("-createdAt", "createdAt", "-createdAt"), "createdAt");
});

test("role helpers: support is staff but not a full admin", () => {
  assert.deepEqual(["user", "support", "admin", "superadmin", undefined].map(isStaff), [false, true, true, true, false]);
  assert.deepEqual(["user", "support", "admin", "superadmin", null].map(isFullAdmin), [false, false, true, true, false]);
});
