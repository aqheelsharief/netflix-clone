import test from "node:test";
import assert from "node:assert/strict";
import { planIndexChanges } from "../utils/indexPlan.js";

const base = [{ name: "_id_", key: { _id: 1 } }, { name: "profile_1", key: { profile: 1 } }];

test("old non-partial unique index is planned for dropping", () => {
  const plan = planIndexChanges([...base, { name: "profile_1_movie_1", key: { profile: 1, movie: 1 }, unique: true }]);
  assert.deepEqual(plan, { drop: ["profile_1_movie_1"] });
});

test("a partial index with the old name, or no index at all, plans nothing", () => {
  assert.deepEqual(planIndexChanges([...base, { name: "profile_1_movie_1", partialFilterExpression: { movie: { $type: "objectId" } } }]), { drop: [] });
  assert.deepEqual(planIndexChanges(base), { drop: [] });
  assert.deepEqual(planIndexChanges([]), { drop: [] });
  assert.deepEqual(planIndexChanges(undefined), { drop: [] });
});

test("running the plan twice is a no-op (second run sees no old index)", () => {
  let indexes = [...base, { name: "profile_1_movie_1", unique: true }];
  const apply = (plan) => { indexes = indexes.filter((i) => !plan.drop.includes(i.name)); return plan.drop.length; };
  assert.equal(apply(planIndexChanges(indexes)), 1);
  assert.equal(apply(planIndexChanges(indexes)), 0);
});

test("the new partial indexes (different names) are never planned for dropping", () => {
  const plan = planIndexChanges([
    { name: "watchlist_profile_movie_uq", partialFilterExpression: { movie: { $type: "objectId" } } },
    { name: "watchlist_profile_series_uq", partialFilterExpression: { series: { $type: "objectId" } } },
  ]);
  assert.deepEqual(plan, { drop: [] });
});
