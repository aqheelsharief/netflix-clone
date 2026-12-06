import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { createOptionalProfile } = await import("../middleware/optionalProfile.middleware.js");
const { seasonUpdateSchema, episodeUpdateSchema, publishSchema, seriesUpdateSchema } = await import("../validators/series.schema.js");

const run = (mw, req) => new Promise((resolve) => { Promise.resolve(mw(req, {}, (e) => resolve({ e }))).catch((e) => resolve({ e })); });

test("optionalProfile: no profileId -> neither guard runs", async () => {
  let calls = 0;
  const mw = createOptionalProfile({ protect: (q, s, n) => { calls++; n(); }, withOwnedProfile: (q, s, n) => { calls++; n(); } });
  const { e } = await run(mw, { query: {} });
  assert.equal(e, undefined);
  assert.equal(calls, 0);
});

test("optionalProfile: profileId -> protect then ownership, in order", async () => {
  const order = [];
  const mw = createOptionalProfile({ protect: (q, s, n) => { order.push("p"); n(); }, withOwnedProfile: (q, s, n) => { order.push("o"); n(); } });
  await run(mw, { query: { profileId: "x" } });
  assert.deepEqual(order, ["p", "o"]);
});

test("optionalProfile: protect failure stops the chain and surfaces the error", async () => {
  const boom = new Error("nope");
  let owned = false;
  const mw = createOptionalProfile({ protect: (q, s, n) => n(boom), withOwnedProfile: (q, s, n) => { owned = true; n(); } });
  const { e } = await run(mw, { query: { profileId: "x" } });
  assert.equal(e, boom);
  assert.equal(owned, false);
});

test("optionalProfile: a throwing/async-rejecting guard is forwarded, not swallowed", async () => {
  const boom = new Error("async");
  const mw = createOptionalProfile({ protect: (q, s, n) => n(), withOwnedProfile: async () => { throw boom; } });
  assert.equal((await run(mw, { query: { profileId: "x" } })).e, boom);
});

test("S41: seasonNumber / series refused on season update with the documented message", () => {
  for (const body of [{ seasonNumber: 2 }, { series: "a".repeat(24) }, { title: "x", seasonNumber: 2 }]) {
    const r = seasonUpdateSchema.safeParse(body);
    assert.equal(r.success, false);
    assert.match(JSON.stringify(r.error.issues), /Season number cannot be changed\. Create a new season instead\./);
  }
  assert.equal(seasonUpdateSchema.safeParse({ title: "Fine" }).success, true);
});

test("episode update refuses season/seasonNumber/series; empty body refused only where schema says so", () => {
  for (const key of ["season", "seasonNumber", "series"]) {
    assert.equal(episodeUpdateSchema.safeParse({ title: "x", [key]: "1" }).success, false, key);
  }
  assert.equal(episodeUpdateSchema.safeParse({ title: "x" }).success, true);
});

test("publishSchema wants a real boolean", () => {
  assert.equal(publishSchema.safeParse({ isPublished: true }).success, true);
  assert.equal(publishSchema.safeParse({ isPublished: false }).success, true);
  for (const v of ["true", "false", 1, 0, null, undefined]) assert.equal(publishSchema.safeParse({ isPublished: v }).success, false, String(v));
});

test("series update: at least one field", () => {
  assert.equal(seriesUpdateSchema.safeParse({}).success, false);
  assert.equal(seriesUpdateSchema.safeParse({ title: "x" }).success, true);
});
