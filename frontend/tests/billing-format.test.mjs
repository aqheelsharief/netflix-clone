// The machine running the tests may already be in IST, which would hide a missing timeZone. Force a different one.
process.env.TZ = "America/Los_Angeles";
import test from "node:test";
import assert from "node:assert/strict";
// Dynamic imports: static ones would run before the TZ line above.
const { formatINR } = await import("../lib/billing/money.ts");
const { formatDate, formatDateTime, daysUntil } = await import("../lib/billing/dates.ts");

test("formatINR: whole rupees have no decimals, paise show two", () => {
  assert.equal(formatINR(14900), "₹149");
  assert.equal(formatINR(29900), "₹299");
  assert.equal(formatINR(49900), "₹499");
  assert.equal(formatINR(150), "₹1.50");
  assert.equal(formatINR(29950), "₹299.50");
  assert.equal(formatINR(0), "₹0");
  assert.equal(formatINR(7), "₹0.07");
});

test("formatINR: Indian digit grouping, negatives, and bad input", () => {
  assert.equal(formatINR(10000000), "₹1,00,000");
  assert.equal(formatINR(-5000), "-₹50");
  for (const bad of [null, undefined, 12.5, Number.NaN, Infinity, "299"]) assert.equal(formatINR(bad), "—");
});

test("formatDate: Asia/Kolkata, same as the emails", () => {
  assert.equal(formatDate("2026-11-28T10:00:00Z"), "28 Nov 2026");
  assert.equal(formatDateTime("2026-11-28T10:00:00+05:30"), "28 Nov 2026, 10:00 am");
});

test("formatDate around midnight IST: the Indian calendar day wins, not UTC", () => {
  assert.equal(formatDate("2026-11-27T18:29:59Z"), "27 Nov 2026"); // 23:59:59 IST on the 27th
  assert.equal(formatDate("2026-11-27T18:30:00Z"), "28 Nov 2026"); // 00:00:00 IST on the 28th
  assert.equal(formatDate("2026-12-31T20:00:00Z"), "1 Jan 2027");
});

test("formatDate: unusable input gives an empty string, never 'Invalid Date'", () => {
  for (const bad of [null, undefined, "", "not a date"]) {
    assert.equal(formatDate(bad), "");
    assert.equal(formatDateTime(bad), "");
  }
});

test("daysUntil: whole days rounded up, never negative, null without a date", () => {
  const now = Date.parse("2026-11-28T10:00:00Z");
  assert.equal(daysUntil("2026-12-10T10:00:00Z", now), 12);
  assert.equal(daysUntil("2026-12-10T09:00:00Z", now), 12); // 11 days 23 h still reads "12 days" until it is under 11
  assert.equal(daysUntil("2026-11-28T10:00:01Z", now), 1);
  assert.equal(daysUntil("2026-11-28T10:00:00Z", now), 0);
  assert.equal(daysUntil("2026-11-01T00:00:00Z", now), 0);
  assert.equal(daysUntil(null, now), null);
  assert.equal(daysUntil("nope", now), null);
  assert.equal(daysUntil(new Date("2026-11-29T10:00:00Z"), new Date(now)), 1);
});
