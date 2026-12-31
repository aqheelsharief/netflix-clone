import { test } from "node:test";
import assert from "node:assert/strict";
import { paiseToRupees, planValues, readPlanForm, rupeesToPaise } from "../lib/admin/planForm.ts";

test("rupees to paise is exact and strict", () => {
  assert.equal(rupeesToPaise("4.35"), 435);
  assert.equal(rupeesToPaise("499"), 49900);
  assert.equal(rupeesToPaise("499.5"), 49950);
  for (const bad of ["", "-1", "1.234", "1,000", "abc", "1e3"]) assert.equal(rupeesToPaise(bad), null, bad);
  assert.equal(paiseToRupees(49900), "499");
  assert.equal(paiseToRupees(49905), "499.05");
});

test("only changed plan fields are sent", () => {
  const plan = { name: "Basic", pricePaise: 19900, maxStreams: 1, maxQuality: 480, features: ["One screen"] };
  assert.deepEqual(readPlanForm(planValues(plan), plan), { errors: {}, patch: {} });
  assert.deepEqual(readPlanForm({ ...planValues(plan), price: "249" }, plan).patch, { pricePaise: 24900 });
  assert.ok(readPlanForm({ ...planValues(plan), price: "0" }, plan).errors.price);
});
