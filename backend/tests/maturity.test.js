import test from "node:test";
import assert from "node:assert/strict";
import { canProfileWatch, profileCap, titleRank } from "../utils/maturity.js";

const kids = { isKids: true, maturityLevel: "7+" };
const main = { isKids: false, maturityLevel: "All" }; // "All" on a profile = no limit
const teen = { isKids: false, maturityLevel: "13+" };
const sixteen = { isKids: false, maturityLevel: "16+" };

test("Kids profile: All and 7+ only", () => {
  assert.equal(canProfileWatch(kids, "All"), true);
  assert.equal(canProfileWatch(kids, "7+"), true);
  assert.equal(canProfileWatch(kids, "13+"), false);
  assert.equal(canProfileWatch(kids, "16+"), false);
  assert.equal(canProfileWatch(kids, "18+"), false);
});

test("Kids profile is capped at 7+ even if its level says otherwise", () => {
  assert.equal(canProfileWatch({ isKids: true, maturityLevel: "18+" }, "13+"), false);
  assert.equal(canProfileWatch({ isKids: true, maturityLevel: "All" }, "13+"), false);
  assert.equal(profileCap({ isKids: true, maturityLevel: "All" }), 7);
});

test("main profile with level All can watch everything", () => {
  for (const rating of ["All", "7+", "13+", "16+", "18+"]) {
    assert.equal(canProfileWatch(main, rating), true, rating);
  }
});

test("a 13+ profile cannot watch 16+ or 18+", () => {
  assert.equal(canProfileWatch(teen, "13+"), true);
  assert.equal(canProfileWatch(teen, "16+"), false);
  assert.equal(canProfileWatch(teen, "18+"), false);
});

test("a 16+ profile cannot watch 18+", () => {
  assert.equal(canProfileWatch(sixteen, "16+"), true);
  assert.equal(canProfileWatch(sixteen, "18+"), false);
});

test("unknown or missing title ratings count as 18+", () => {
  assert.equal(titleRank(undefined), 18);
  assert.equal(titleRank("TV-14"), 18);
  assert.equal(titleRank("toString"), 18); // must not fall for prototype keys
  assert.equal(canProfileWatch(kids, undefined), false);
  assert.equal(canProfileWatch(kids, "TV-14"), false);
  assert.equal(canProfileWatch(teen, undefined), false);
  assert.equal(canProfileWatch(main, undefined), true);
});

test("a profile with a missing level is unrestricted unless it is Kids", () => {
  assert.equal(canProfileWatch({ isKids: false }, "18+"), true);
  assert.equal(canProfileWatch({ isKids: true }, "13+"), false);
});

// ---- allowedRatings (Task 1) ----
import { allowedRatings } from "../utils/maturity.js";

test("allowedRatings: Kids -> All, 7+", () => {
  assert.deepEqual(allowedRatings(kids), ["All", "7+"]);
});

test("allowedRatings: each level, and 'All' means everything", () => {
  assert.deepEqual(allowedRatings(teen), ["All", "7+", "13+"]);
  assert.deepEqual(allowedRatings(sixteen), ["All", "7+", "13+", "16+"]);
  assert.deepEqual(allowedRatings(main), ["All", "7+", "13+", "16+", "18+"]);
});

test("allowedRatings: Kids wins over a high level", () => {
  assert.deepEqual(allowedRatings({ isKids: true, maturityLevel: "18+" }), ["All", "7+"]);
});

test("allowedRatings and canProfileWatch agree for every rating and profile", () => {
  const profiles = [kids, main, teen, sixteen, { isKids: true, maturityLevel: "All" }, {}, null];
  for (const profile of profiles) {
    const list = allowedRatings(profile);
    for (const rating of ["All", "7+", "13+", "16+", "18+"]) {
      assert.equal(list.includes(rating), canProfileWatch(profile, rating), `${JSON.stringify(profile)} / ${rating}`);
    }
  }
});

test("unknown or missing rating: never in a restricted profile's list (fails closed)", () => {
  for (const profile of [kids, teen, sixteen]) {
    for (const rating of ["R", "", undefined, null]) {
      assert.equal(allowedRatings(profile).includes(rating), false);
      assert.equal(canProfileWatch(profile, rating), false);
    }
  }
  // Known edge: such a title counts as 18+, so an unrestricted profile may watch it (canProfileWatch)
  // but the Mongo $in list only has the five real ratings. The candidate query therefore skips
  // untagged titles for everyone. Fail-closed by design; run `npm run migrate:maturity` to tag them.
  assert.equal(canProfileWatch(main, "R"), true);
  assert.equal(allowedRatings(main).includes("R"), false);
});

// ---- Task 5 additions ----
import { ceilingRank, maturityFilter } from "../utils/maturity.js";

test("ceilingRank: Kids 7 even with level All, non-Kids All = 18, 13+ = 13", () => {
  assert.equal(ceilingRank({ isKids: true, maturityLevel: "All" }), 7);
  assert.equal(ceilingRank({ isKids: false, maturityLevel: "All" }), 18);
  assert.equal(ceilingRank({ isKids: false, maturityLevel: "13+" }), 13);
});

test("allowedRatings for a 13+ profile: All, 7+, 13+ (not 16+/18+)", () => {
  assert.deepEqual(allowedRatings({ isKids: false, maturityLevel: "13+" }), ["All", "7+", "13+"]);
  assert.deepEqual(allowedRatings({ isKids: true, maturityLevel: "18+" }), ["All", "7+"]);
});

test("maturityFilter returns {} only when unrestricted", () => {
  assert.deepEqual(maturityFilter({ isKids: false, maturityLevel: "All" }), {});
  assert.deepEqual(maturityFilter({ isKids: false, maturityLevel: "18+" }), {});
  assert.deepEqual(maturityFilter({ isKids: false, maturityLevel: "16+" }), { maturityRating: { $in: ["All", "7+", "13+", "16+"] } });
  assert.deepEqual(maturityFilter({ isKids: true, maturityLevel: "7+" }), { maturityRating: { $in: ["All", "7+"] } });
});

test("unknown or missing content rating counts as 18", () => {
  assert.equal(canProfileWatch({ isKids: false, maturityLevel: "16+" }, undefined), false);
  assert.equal(canProfileWatch({ isKids: false, maturityLevel: "16+" }, "PG-13"), false);
  assert.equal(canProfileWatch({ isKids: false, maturityLevel: "All" }, "PG-13"), true);
});
