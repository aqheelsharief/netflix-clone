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
