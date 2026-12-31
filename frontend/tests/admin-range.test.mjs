import { test } from "node:test";
import assert from "node:assert/strict";
import { rangeProblem, readRange } from "../lib/admin/range.ts";

const today = "2026-12-26";
const read = (qs) => readRange(new URLSearchParams(qs), today);

test("range from the URL", () => {
  assert.deepEqual(read(""), { range: "30d" });
  assert.deepEqual(read("range=12m"), { range: "12m" });
  assert.deepEqual(read("range=5y"), { range: "30d" });
  assert.deepEqual(read("from=2026-12-01&to=2026-12-10"), { from: "2026-12-01", to: "2026-12-10" });
  assert.deepEqual(read("from=2026-12-10&to=2026-12-01"), { range: "30d" });
});

test("custom range limits", () => {
  assert.ok(rangeProblem("2026-12-01", "2026-12-27", today));
  assert.ok(rangeProblem("2025-01-01", "2026-12-01", today));
  assert.ok(rangeProblem("2026-02-30", "2026-03-01", today));
  assert.equal(rangeProblem("2026-12-26", "2026-12-26", today), null);
});
