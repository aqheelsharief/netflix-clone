import test from "node:test";
import assert from "node:assert/strict";
import { parseRange } from "../utils/rangeParser.js";

const SIZE = 1000;
const range = (start, end) => ({ type: "range", start, end });
const NONE = { type: "none" };
const UNSAT = { type: "unsatisfiable" };

// [name, header, size, expected]  (numbers match the table in the Task 2 roadmap)
const cases = [
  ["1 no header", undefined, SIZE, NONE],
  ["2 bytes=0-99", "bytes=0-99", SIZE, range(0, 99)],
  ["3 open end", "bytes=500-", SIZE, range(500, 999)],
  ["4 suffix", "bytes=-100", SIZE, range(900, 999)],
  ["5 bytes=0- (what browsers send first)", "bytes=0-", SIZE, range(0, 999)],
  ["6 end past the file is clamped", "bytes=900-5000", SIZE, range(900, 999)],
  ["7 suffix bigger than the file = whole file", "bytes=-5000", SIZE, range(0, 999)],
  ["8 single byte", "bytes=0-0", SIZE, range(0, 0)],
  ["9 start beyond the file", "bytes=1000-1100", SIZE, UNSAT],
  ["10 open range beyond the file", "bytes=2000-", SIZE, UNSAT],
  ["11 suffix of zero bytes", "bytes=-0", SIZE, UNSAT],
  ["12 last < first is invalid: ignore", "bytes=100-50", SIZE, NONE],
  ["13 multiple ranges: ignore", "bytes=0-1,5-6", SIZE, NONE],
  ["14a junk", "bytes=abc", SIZE, NONE],
  ["14b empty spec", "bytes=", SIZE, NONE],
  ["14c dash only", "bytes=-", SIZE, NONE],
  ["14d three numbers", "bytes=1-2-3", SIZE, NONE],
  ["14e trailing dash after suffix", "bytes=-5-", SIZE, NONE],
  ["14f other unit", "items=0-5", SIZE, NONE],
  ["14g signed number", "bytes=+1-5", SIZE, NONE],
  ["14h decimal", "bytes=1.5-9", SIZE, NONE],
  ["15 surrounding spaces are tolerated", "bytes= 0-99 ", SIZE, range(0, 99)],
  ["15b unit is case-insensitive", "BYTES=0-99", SIZE, range(0, 99)],
  ["16 empty file, no range", undefined, 0, NONE],
  ["17 empty file, range", "bytes=0-", 0, UNSAT],
  ["18 empty file, suffix", "bytes=-5", 0, UNSAT],
  ["19 huge start number", "bytes=99999999999999999999-", SIZE, UNSAT],
  ["20 huge end number is clamped", "bytes=0-99999999999999999999", SIZE, range(0, 999)],
  ["21 huge suffix = whole file", "bytes=-99999999999999999999", SIZE, range(0, 999)],
  ["22 last < first even when first is past the end", "bytes=2000-100", SIZE, NONE],
  ["23 header is not a string", ["bytes=0-1"], SIZE, NONE],
];

for (const [name, header, size, expected] of cases) {
  test(`parseRange: ${name}`, () => {
    assert.deepEqual(parseRange(header, size), expected);
  });
}
