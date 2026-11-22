import test from "node:test";
import assert from "node:assert/strict";
import { assessLogin } from "../services/loginRiskService.js";

const ON = { alertOnNewDevice: true, alertOnUnusualLocation: true, alertOnFailures: true, threshold: 40 };
const home = { fingerprint: "fpA", country: "IN", ipPrefix: "49.37" };
const history = (extra = {}) => ({ successfulLogins: [home, { ...home, fingerprint: "fpB" }], recentFailures: 0, ...extra });
const cur = (extra = {}) => ({ fingerprint: "fpA", country: "IN", ipPrefix: "49.37", isPrivateIp: false, ...extra });
const codes = (r) => r.reasons.map((x) => x.code);

test("first login is never flagged", () => {
  const r = assessLogin({ successfulLogins: [], recentFailures: 9 }, cur({ fingerprint: "new", country: "US" }), ON);
  assert.deepEqual(r, { firstLogin: true, score: 0, reasons: [], suppressed: [], shouldAlert: false });
});

test("known device, country and network: score 0, no alert", () => {
  const r = assessLogin(history(), cur(), ON);
  assert.equal(r.score, 0);
  assert.equal(r.shouldAlert, false);
  assert.deepEqual(r.reasons, []);
});

test("new device, same country: 40, alert", () => {
  const r = assessLogin(history(), cur({ fingerprint: "fpNEW" }), ON);
  assert.deepEqual(codes(r), ["NEW_DEVICE"]);
  assert.equal(r.score, 40);
  assert.equal(r.shouldAlert, true);
});

test("known device, new country (VPN/travel): 40, alert at default threshold", () => {
  const r = assessLogin(history(), cur({ country: "DE", ipPrefix: "5.9" }), ON);
  assert.deepEqual(codes(r), ["NEW_COUNTRY"]);
  assert.equal(r.score, 40);
  assert.equal(r.shouldAlert, true);
});

test("new device AND new country: 80, alert", () => {
  const r = assessLogin(history(), cur({ fingerprint: "fpNEW", country: "DE" }), ON);
  assert.equal(r.score, 80);
  assert.equal(r.shouldAlert, true);
  assert.equal(r.reasons.length, 2);
});

test("new IP inside the same ISP block (dynamic IP / VPN endpoint nearby): score 0", () => {
  // same two-octet prefix => same prefix => not new
  const r = assessLogin(history(), cur({ ipPrefix: "49.37" }), ON);
  assert.equal(r.score, 0);
  assert.equal(r.shouldAlert, false);
});

test("new prefix, same country: NEW_NETWORK 5, no alert", () => {
  const r = assessLogin(history(), cur({ ipPrefix: "106.51" }), ON);
  assert.deepEqual(codes(r), ["NEW_NETWORK"]);
  assert.equal(r.score, 5);
  assert.equal(r.shouldAlert, false);
});

test("3 failures then success on known device/network: 30, no alert at 40", () => {
  const r = assessLogin(history({ recentFailures: 3 }), cur(), ON);
  assert.deepEqual(codes(r), ["REPEATED_FAILURES"]);
  assert.equal(r.score, 30);
  assert.equal(r.shouldAlert, false);
});

test("3 failures + NEW_NETWORK = 35, still no alert; threshold 30 alerts", () => {
  const h = history({ recentFailures: 3 });
  const c = cur({ ipPrefix: "106.51" });
  const r = assessLogin(h, c, ON);
  assert.equal(r.score, 35);
  assert.equal(r.shouldAlert, false);
  assert.equal(assessLogin(h, c, { ...ON, threshold: 30 }).shouldAlert, true);
});

test("5 failures weigh 50 and alert", () => {
  const r = assessLogin(history({ recentFailures: 5 }), cur(), ON);
  assert.equal(r.score, 50);
  assert.equal(r.reasons[0].weight, 50);
  assert.equal(r.shouldAlert, true);
});

test("failures plus new device: 70", () => {
  const r = assessLogin(history({ recentFailures: 3 }), cur({ fingerprint: "fpNEW" }), ON);
  assert.equal(r.score, 70);
  assert.deepEqual(codes(r), ["NEW_DEVICE", "REPEATED_FAILURES"]);
});

test("null country (unknown geo) skips country rules", () => {
  const r = assessLogin(history(), cur({ country: null, ipPrefix: "" }), ON);
  assert.deepEqual(r.reasons, []);
  assert.equal(r.shouldAlert, false);
});

test("private/loopback IP never raises location alerts (local development)", () => {
  const r = assessLogin(history(), cur({ country: null, ipPrefix: "192.168", isPrivateIp: true }), ON);
  assert.equal(r.score, 0);
});

test("each setting off in turn moves its reason to suppressed", () => {
  const h = history({ recentFailures: 5 });
  const c = cur({ fingerprint: "fpNEW", country: "DE" });
  const noDevice = assessLogin(h, c, { ...ON, alertOnNewDevice: false });
  assert.deepEqual(noDevice.suppressed, ["NEW_DEVICE"]);
  assert.equal(noDevice.score, 90);
  const noLoc = assessLogin(h, c, { ...ON, alertOnUnusualLocation: false });
  assert.deepEqual(noLoc.suppressed, ["NEW_COUNTRY"]);
  const noFail = assessLogin(h, c, { ...ON, alertOnFailures: false });
  assert.deepEqual(noFail.suppressed, ["REPEATED_FAILURES"]);
  assert.equal(noFail.score, 80);
});

test("all three settings off: no reasons, detected ones suppressed, no alert", () => {
  const r = assessLogin(
    history({ recentFailures: 5 }),
    cur({ fingerprint: "fpNEW", country: "DE" }),
    { alertOnNewDevice: false, alertOnUnusualLocation: false, alertOnFailures: false, threshold: 10 },
  );
  assert.deepEqual(r.reasons, []);
  assert.deepEqual([...r.suppressed].sort(), ["NEW_COUNTRY", "NEW_DEVICE", "REPEATED_FAILURES"]);
  assert.equal(r.score, 0);
  assert.equal(r.shouldAlert, false);
});

test("threshold boundary: score equal to threshold alerts, one below does not", () => {
  const h = history();
  const c = cur({ fingerprint: "fpNEW" }); // score 40
  assert.equal(assessLogin(h, c, { ...ON, threshold: 40 }).shouldAlert, true);
  assert.equal(assessLogin(h, c, { ...ON, threshold: 41 }).shouldAlert, false);
  assert.equal(assessLogin(h, c, { ...ON, threshold: 100 }).shouldAlert, false);
});

test("threshold 10 with only NEW_NETWORK (5): no alert; the score must reach the threshold", () => {
  const r = assessLogin(history(), cur({ ipPrefix: "106.51" }), { ...ON, threshold: 10 });
  assert.equal(r.score, 5);
  assert.equal(r.shouldAlert, false);
});

test("score is capped at 100", () => {
  const r = assessLogin(history({ recentFailures: 9 }), cur({ fingerprint: "n", country: "DE" }), ON);
  assert.equal(r.score, 100); // 40 + 40 + 50 = 130 -> 100
});

test("deterministic, does not mutate inputs, stable ordering (weight desc, then code)", () => {
  const h = history({ recentFailures: 3 });
  const c = cur({ fingerprint: "fpNEW", country: "DE" });
  const snapshot = JSON.stringify([h, c, ON]);
  const a = assessLogin(h, c, ON);
  const b = assessLogin(h, c, ON);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify([h, c, ON]), snapshot);
  assert.deepEqual(codes(a), ["NEW_COUNTRY", "NEW_DEVICE", "REPEATED_FAILURES"]); // 40,40 (alpha), 30
});
