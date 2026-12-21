import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Plan from "../models/Plan.js";
import Subscription from "../models/Subscription.js";
import Payment from "../models/Payment.js";
import WebhookEvent from "../models/WebhookEvent.js";
import StreamLease from "../models/StreamLease.js";
import Counter from "../models/Counter.js";

/*
| No MongoDB here, so these tests check two things only:
|  1. the index DEFINITIONS the race-safety depends on (unique, sparse, partial, TTL), and
|  2. the schema validation (validateSync needs no connection).
| That the indexes really reject duplicates is proven on a real server by `npm run check:billing-indexes`.
*/
const oid = () => new mongoose.Types.ObjectId();
// Several indexes can share a key (e.g. a plain `index: true` plus the unique one): prefer the strictest.
const findIndex = (Model, key) => {
  const matches = Model.schema.indexes().filter(([fields]) => JSON.stringify(fields) === JSON.stringify(key));
  return matches.find(([, o]) => o.unique || o.expireAfterSeconds !== undefined) ?? matches[0];
};
const ids = () => ({ userId: oid(), subscriptionId: oid() });
// validateSync() skips pre("validate") hooks, so cross-field rules need the async validate().
const msgs = (doc) => Object.values(doc.validateSync()?.errors ?? {}).map((e) => e.message).join("|");
const amsgs = async (doc) => {
  try {
    await doc.validate();
    return "";
  } catch (error) {
    return Object.values(error.errors ?? {}).map((e) => e.message).join("|");
  }
};

const sub = (over = {}) => ({
  userId: oid(), planCode: "basic", priceSnapshotPaise: 14900, status: "active", isLive: true, provider: "simulated", ...over,
});
const pay = (over = {}) => ({
  ...ids(), kind: "initial", planCode: "basic", amountPaise: 14900, provider: "simulated", ...over,
});
const lease = (over = {}) => ({
  userId: oid(), sessionId: "sid", profileId: oid(), contentType: "movie", contentId: oid(),
  lastSeenAt: new Date(), expiresAt: new Date(), ...over,
});

// ---------- indexes ----------
test("Subscription: one LIVE subscription per user (unique + partial isLive:true)", () => {
  const [, options] = findIndex(Subscription, { userId: 1 });
  assert.equal(options.unique, true);
  assert.deepEqual(options.partialFilterExpression, { isLive: true });
});

test("Subscription: providerSubscriptionId is sparse unique; sweep index exists", () => {
  const [, options] = findIndex(Subscription, { providerSubscriptionId: 1 });
  assert.equal(options.unique, true);
  assert.equal(options.sparse, true);
  assert.ok(findIndex(Subscription, { status: 1, currentPeriodEnd: 1 }));
});

test("Payment: providerPaymentId and receiptNumber are sparse unique; history index exists", () => {
  for (const key of [{ providerPaymentId: 1 }, { receiptNumber: 1 }]) {
    const [, options] = findIndex(Payment, key);
    assert.equal(options.unique, true, JSON.stringify(key));
    assert.equal(options.sparse, true, JSON.stringify(key));
  }
  assert.ok(findIndex(Payment, { userId: 1, createdAt: -1 }));
});

test("WebhookEvent: eventId unique, 30-day TTL on receivedAt, retry-sweep index", () => {
  assert.equal(WebhookEvent.schema.path("eventId").options.unique, true);
  const [, ttl] = findIndex(WebhookEvent, { receivedAt: 1 });
  assert.equal(ttl.expireAfterSeconds, 30 * 24 * 60 * 60);
  assert.ok(findIndex(WebhookEvent, { status: 1, receivedAt: 1 }));
});

test("StreamLease: unique (userId, sessionId), TTL on expiresAt (0 s), user+expiry lookup", () => {
  const [, unique] = findIndex(StreamLease, { userId: 1, sessionId: 1 });
  assert.equal(unique.unique, true);
  const [, ttl] = findIndex(StreamLease, { expiresAt: 1 });
  assert.equal(ttl.expireAfterSeconds, 0);
  assert.ok(findIndex(StreamLease, { userId: 1, expiresAt: 1 }));
});

test("Plan: code and rank are unique", () => {
  assert.equal(Plan.schema.path("code").options.unique, true);
  assert.equal(Plan.schema.path("rank").options.unique, true);
});

// ---------- Subscription validation ----------
test("Subscription: a valid row passes and has the documented defaults", () => {
  const doc = new Subscription(sub());
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc.version, 0);
  assert.equal(doc.cancelAtPeriodEnd, false);
  assert.equal(doc.providerSubscriptionId, undefined); // undefined, not null: sparse index must skip it
});

test("Subscription: isLive must match status (the invariant the partial index relies on)", async () => {
  for (const [status, isLive] of [["active", false], ["incomplete", false], ["past_due", false], ["canceled", true], ["expired", true]]) {
    assert.match(await amsgs(new Subscription(sub({ status, isLive }))), /isLive must be/, `${status}/${isLive}`);
  }
  for (const [status, isLive] of [["active", true], ["incomplete", true], ["past_due", true], ["canceled", false], ["expired", false]]) {
    assert.equal(await amsgs(new Subscription(sub({ status, isLive }))), "", `${status}/${isLive}`);
  }
});

test("Subscription: rejects unknown status, plan, provider and a float price snapshot", () => {
  assert.ok(msgs(new Subscription(sub({ status: "paused" }))));
  assert.ok(msgs(new Subscription(sub({ planCode: "gold" }))));
  assert.ok(msgs(new Subscription(sub({ provider: "stripe" }))));
  assert.match(msgs(new Subscription(sub({ priceSnapshotPaise: 149.5 }))), /integer/);
  assert.ok(msgs(new Subscription(sub({ priceSnapshotPaise: -1 }))));
});

test("Subscription: pendingPlanCode needs pendingChangeAt", async () => {
  assert.match(await amsgs(new Subscription(sub({ pendingPlanCode: "basic" }))), /pendingChangeAt is required/);
  assert.equal(await amsgs(new Subscription(sub({ pendingPlanCode: "basic", pendingChangeAt: new Date() }))), "");
});

test("Subscription: toJSON drops __v", () => {
  assert.equal("__v" in new Subscription(sub()).toJSON(), false);
});

// ---------- Payment validation ----------
test("Payment: valid row passes; refund and amount are integers; refund cannot exceed amount", async () => {
  assert.equal(await amsgs(new Payment(pay())), "");
  assert.match(await amsgs(new Payment(pay({ amountPaise: 100.5 }))), /integer/);
  assert.match(await amsgs(new Payment(pay({ refundedPaise: 20000 }))), /cannot exceed/);
  assert.equal(await amsgs(new Payment(pay({ refundedPaise: 14900 }))), "");
});

test("Payment: rejects unknown kind/status/method; accepts card, upi, netbanking, wallet", () => {
  assert.ok(msgs(new Payment(pay({ kind: "gift" }))));
  assert.ok(msgs(new Payment(pay({ status: "done" }))));
  assert.ok(msgs(new Payment(pay({ method: "cash" }))));
  for (const method of ["card", "upi", "netbanking", "wallet", null]) {
    assert.equal(new Payment(pay({ method })).validateSync(), undefined, String(method));
  }
});

test("Payment: sparse-key fields default to undefined, and no card/VPA/signature fields exist", () => {
  const doc = new Payment(pay());
  assert.equal(doc.providerPaymentId, undefined);
  assert.equal(doc.receiptNumber, undefined);
  const paths = Object.keys(Payment.schema.paths);
  for (const forbidden of ["card", "cardNumber", "vpa", "upiId", "signature", "raw", "payload"]) {
    assert.ok(!paths.includes(forbidden), `Payment must not store ${forbidden}`);
  }
});

// ---------- WebhookEvent / StreamLease / Counter / Plan ----------
test("WebhookEvent: defaults, status enum, error capped at 500 chars", () => {
  const doc = new WebhookEvent({ eventId: "e1", provider: "simulated", type: "payment.captured" });
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc.status, "received");
  assert.equal(doc.attempts, 0);
  assert.ok(doc.receivedAt instanceof Date);
  assert.ok(msgs(new WebhookEvent({ eventId: "e", provider: "simulated", type: "t", status: "bogus" })));
  assert.ok(msgs(new WebhookEvent({ eventId: "e", provider: "simulated", type: "t", error: "x".repeat(501) })));
  assert.equal(new WebhookEvent({ eventId: "e", provider: "simulated", type: "t", error: "x".repeat(500) }).validateSync(), undefined);
});

test("StreamLease: valid for movie and episode; rejects series, unknown quality and a missing session", () => {
  assert.equal(new StreamLease(lease()).validateSync(), undefined);
  assert.equal(new StreamLease(lease({ contentType: "episode", quality: 720 })).validateSync(), undefined);
  assert.equal(new StreamLease(lease({ quality: null })).validateSync(), undefined);
  assert.ok(msgs(new StreamLease(lease({ contentType: "series" }))));
  assert.ok(msgs(new StreamLease(lease({ quality: 4000 }))));
  assert.ok(msgs(new StreamLease(lease({ sessionId: undefined }))));
});

test("Counter: string _id, seq defaults to 0", () => {
  const doc = new Counter({ _id: "receipt-2026" });
  assert.equal(doc.validateSync(), undefined);
  assert.equal(doc._id, "receipt-2026");
  assert.equal(doc.seq, 0);
});

test("Plan: valid row passes; float price, quality 4000, 11 streams are rejected", () => {
  const base = { code: "basic", name: "Basic", pricePaise: 14900, maxStreams: 1, maxQuality: 480, rank: 1 };
  assert.equal(new Plan(base).validateSync(), undefined);
  assert.match(msgs(new Plan({ ...base, pricePaise: 1.5 })), /integer/);
  assert.ok(msgs(new Plan({ ...base, maxQuality: 4000 })));
  assert.ok(msgs(new Plan({ ...base, maxStreams: 11 })));
  assert.equal(new Plan(base).active, true);
});
