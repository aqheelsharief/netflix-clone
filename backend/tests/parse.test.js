import test from "node:test";
import assert from "node:assert/strict";
import { parsePagination, buildPagination, parseIntField, parseSeconds, parseHttpUrl, parseList, parseYear, parseMaturity } from "../utils/parse.js";
import { escapeRegex } from "../utils/escapeRegex.js";

test("parsePagination: page 0, negative, NaN and limit 1000", () => {
  assert.deepEqual(parsePagination({ page: "0" }), { page: 1, limit: 20, skip: 0 });
  assert.deepEqual(parsePagination({ page: "-3", limit: "-5" }), { page: 1, limit: 1, skip: 0 });
  assert.deepEqual(parsePagination({ page: "abc", limit: "xyz" }), { page: 1, limit: 20, skip: 0 });
  assert.equal(parsePagination({ limit: "1000" }).limit, 100);
  assert.deepEqual(parsePagination({ page: "3", limit: "10" }), { page: 3, limit: 10, skip: 20 });
  assert.equal(parsePagination({}, { defaultLimit: 50, maxLimit: 100 }).limit, 50);
});

test("buildPagination matches the movie list (empty result = 0 pages)", () => {
  assert.deepEqual(buildPagination(1, 20, 0), { page: 1, limit: 20, total: 0, totalPages: 0 });
  assert.deepEqual(buildPagination(2, 20, 41), { page: 2, limit: 20, total: 41, totalPages: 3 });
});

test("parseIntField: bounds, strings from multipart forms, junk", () => {
  assert.equal(parseIntField("3", { name: "seasonNumber", min: 1, max: 99 }), 3);
  assert.equal(parseIntField(99, { name: "seasonNumber", min: 1, max: 99 }), 99);
  for (const bad of [0, 100, 1.5, "1.5", "abc", "", null, undefined, {}, [], NaN]) {
    assert.throws(() => parseIntField(bad, { name: "seasonNumber", min: 1, max: 99 }), (e) =>
      e.status === 400 && e.code === "VALIDATION_ERROR" && Boolean(e.extra.fields.seasonNumber), String(bad));
  }
});

test("parseSeconds: rounds to 1 decimal, optional, rejects negatives", () => {
  assert.equal(parseSeconds("12.34", { name: "introStartSec" }), 12.3);
  assert.equal(parseSeconds(0, { name: "x" }), 0);
  assert.equal(parseSeconds(undefined, { name: "x", optional: true }), undefined);
  assert.equal(parseSeconds("", { name: "x", optional: true }), undefined);
  assert.throws(() => parseSeconds(undefined, { name: "x" }));
  assert.throws(() => parseSeconds(-1, { name: "x" }));
  assert.throws(() => parseSeconds("abc", { name: "x" }));
});

test("parseHttpUrl: http(s) only", () => {
  assert.equal(parseHttpUrl(" https://a.com/x.jpg ", { name: "poster" }), "https://a.com/x.jpg");
  assert.equal(parseHttpUrl("http://a.com", { name: "poster" }), "http://a.com");
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "/uploads/a.jpg", "a.com/x", "ftp://a.com", 5, null, ""]) {
    assert.throws(() => parseHttpUrl(bad, { name: "poster" }), (e) => e.status === 400, String(bad));
  }
  assert.equal(parseHttpUrl("", { name: "poster", optional: true }), undefined);
});

test("helpers moved from the movie controller behave the same", () => {
  assert.deepEqual(parseList('["a"," b "]'), ["a", "b"]);
  assert.deepEqual(parseList("a, b,,c"), ["a", "b", "c"]);
  assert.deepEqual(parseList(undefined), []);
  assert.equal(parseYear("2020"), 2020);
  assert.throws(() => parseYear("1800"), /valid year/);
  assert.equal(parseMaturity("13+"), "13+");
  assert.throws(() => parseMaturity("21+"), /Maturity rating must be one of/);
});

test("escapeRegex makes input literal", () => {
  const re = new RegExp(escapeRegex("a.b*(c)"), "i");
  assert.equal(re.test("xx A.B*(C) yy"), true);
  assert.equal(re.test("aXb*(c)"), false);
  assert.equal(new RegExp(escapeRegex("(a+)+$")).test("aaaaaaaaaaaaaaaaaaaaaaaa!"), false);
});
