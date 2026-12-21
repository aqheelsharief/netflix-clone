import test from "node:test";
import assert from "node:assert/strict";
import { describeBillingError, isSilentCode, getErrorCode } from "../lib/billing/billingErrors.ts";

const http = (status, code, message = "server words") => ({ response: { status, data: { success: false, code, message } } });

const ROWS = [
  ["SUBSCRIPTION_REQUIRED", "Subscribe to watch", "Pick a plan to start streaming.", { label: "View plans", href: "/pricing" }],
  ["QUALITY_NOT_ALLOWED", "Quality not in your plan", "That quality needs a higher plan.", { label: "Compare plans", href: "/pricing" }],
  ["SUBSCRIPTION_ALREADY_ACTIVE", "You already have a plan", "Manage it from your billing page.", { label: "Go to billing", href: "/account/billing" }],
  ["PLAN_NOT_FOUND", "Plan unavailable", "That plan is no longer offered. Refresh to see current plans.", { label: "Refresh", href: null }],
  ["NO_ACTIVE_SUBSCRIPTION", "No active subscription", "There is nothing to change.", { label: "View plans", href: "/pricing" }],
  ["PAYMENT_SIGNATURE_INVALID", "We could not confirm that payment", "If you were charged it will appear within a few minutes. Check your billing page or email.", { label: "Go to billing", href: "/account/billing" }],
  ["PAYMENT_PROVIDER_ERROR", "Payment service unavailable", "Nothing was charged. Try again in a moment.", { label: "Try again", href: null }],
];

test("every row of the error table gives exactly the agreed words", () => {
  for (const [code, title, message, action] of ROWS) {
    const v = describeBillingError(http(400, code));
    assert.deepEqual(v, { title, message, action }, code);
  }
});

test("STREAM_LIMIT_REACHED names the plan's screen count when known, and still reads well when not", () => {
  const known = describeBillingError(http(409, "STREAM_LIMIT_REACHED"), { maxStreams: 2 });
  assert.equal(known.title, "Too many screens");
  assert.equal(known.message, "Your plan allows 2 at once. Stop another stream or upgrade.");
  assert.deepEqual(known.action, { label: "Manage plan", href: "/account/billing" });
  assert.match(describeBillingError(http(409, "STREAM_LIMIT_REACHED")).message, /a limited number of screens at once/);
  assert.ok(!/null|undefined|NaN/.test(describeBillingError(http(409, "STREAM_LIMIT_REACHED"), { maxStreams: null }).message));
});

test("INVALID_PLAN_CHANGE is the one place the server's own sentence is shown", () => {
  const v = describeBillingError(http(400, "INVALID_PLAN_CHANGE", "You can only move to a cheaper plan at the end of the period."));
  assert.equal(v.title, "Can't make that change");
  assert.equal(v.message, "You can only move to a cheaper plan at the end of the period.");
  assert.equal(v.action, null);
  assert.ok(describeBillingError(http(400, "INVALID_PLAN_CHANGE", "")).message.length > 10);
});

test("HTTP 429 wins over any code; no response means offline; everything else is generic", () => {
  assert.deepEqual(describeBillingError(http(429, "SUBSCRIPTION_REQUIRED")), { title: "Slow down", message: "Too many attempts. Wait a minute and try again.", action: null });
  const offline = { title: "You are offline", message: "Check your connection and try again.", action: { label: "Retry", href: null } };
  assert.deepEqual(describeBillingError({ request: {}, message: "Network Error", code: "ERR_NETWORK" }), offline);
  assert.deepEqual(describeBillingError({ message: "Network Error" }), offline);
  const generic = { title: "Something went wrong", message: "Try again. If it keeps happening, contact support.", action: { label: "Try again", href: null } };
  assert.deepEqual(describeBillingError(http(500, "SOMETHING_NEW")), generic);
  assert.deepEqual(describeBillingError(http(500, undefined)), generic);
  assert.deepEqual(describeBillingError(new Error("boom")), generic);
  assert.deepEqual(describeBillingError(null), generic);
  assert.deepEqual(describeBillingError(undefined), generic);
});

test("nothing from the server leaks except INVALID_PLAN_CHANGE: no ids, no capital-letter codes, no gateway text", () => {
  const gateway = "BAD_REQUEST_ERROR: The id provided does not exist rzp_test_abc123 order_Nxyz";
  for (const code of [...ROWS.map((r) => r[0]), "STREAM_LIMIT_REACHED", "WHATEVER", undefined]) {
    const v = describeBillingError(http(502, code, gateway), { maxStreams: 3 });
    const text = `${v.title} ${v.message}`;
    assert.ok(!/BAD_REQUEST|rzp_|order_|[A-Z]{3,}_[A-Z]{3,}/.test(text), `${code}: ${text}`);
  }
});

test("STREAM_LEASE_EXPIRED is silent for the player and never produces its own words", () => {
  assert.equal(isSilentCode(http(403, "STREAM_LEASE_EXPIRED")), true);
  assert.equal(isSilentCode(http(403, "SUBSCRIPTION_REQUIRED")), false);
  assert.equal(isSilentCode(null), false);
  assert.equal(getErrorCode(http(403, "STREAM_LEASE_EXPIRED")), "STREAM_LEASE_EXPIRED");
  assert.equal(getErrorCode({}), null);
  assert.ok(!/LEASE/.test(JSON.stringify(describeBillingError(http(403, "STREAM_LEASE_EXPIRED")))));
});
