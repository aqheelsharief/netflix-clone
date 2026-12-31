import test from "node:test";
import assert from "node:assert/strict";
import * as p from "../services/analytics/pipelines.js";
import { fillSeries } from "../services/analytics/analyticsService.js";
import { createTtlCache } from "../services/analytics/cache.js";
import { parseDateRange } from "../utils/dateRange.js";

const range = parseDateRange({ from: "2026-01-01", to: "2026-03-31" }, new Date("2026-06-01T00:00:00Z"), "Asia/Kolkata");

test("every pipeline filters first and uses the analytics zone", () => {
  for (const [name, build] of Object.entries(p)) {
    if (name === "bucketKey") continue;
    const stages = build(range);
    assert.ok(stages[0].$match, name);
    const json = JSON.stringify(stages);
    assert.ok(!json.includes("$where") && !json.includes("$function"), name);
    for (const [, body] of json.matchAll(/"\$dateToString":\{(.*?)\}/g)) assert.ok(body.includes('"timezone":"Asia/Kolkata"'), name);
  }
  for (const name of ["topMovies", "topSeries", "topEpisodes"]) assert.ok(p[name](range).some((s) => s.$limit === 10), name);
});

test("gaps are filled per day and per week", () => {
  const days = fillSeries([{ _id: "2026-02-01", n: 4 }], { from: "2026-01-30", to: "2026-02-02", bucket: "day" }, ["n"]);
  assert.deepEqual(days.map((d) => d.n), [0, 0, 4, 0]);
  const weeks = fillSeries([], { from: "2026-01-01", to: "2026-01-14", bucket: "week" }, ["n"]);
  assert.deepEqual(weeks.map((d) => d.date), ["2025-12-29", "2026-01-05", "2026-01-12"]); // Mondays
  assert.equal(fillSeries([], { from: "2026-01-01", to: "2027-01-01", bucket: "day" }, ["n"]).length, 366);
});

test("cache: shares one load, expires, never keeps a failure", async () => {
  let clock = 0;
  let loads = 0;
  const cache = createTtlCache({ ttlMs: 10, maxEntries: 2, now: () => clock });
  const load = async () => ++loads;
  const [a, b] = await Promise.all([cache.get("k", load), cache.get("k", load)]);
  assert.deepEqual([a.value, b.value, b.cached], [1, 1, true]);
  clock = 11;
  assert.equal((await cache.get("k", load)).value, 2);
  await assert.rejects(cache.get("bad", async () => { throw new Error("boom"); }));
  assert.equal((await cache.get("bad", load)).value, 3);
});
