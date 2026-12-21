import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";
import { hmacHex } from "../services/billing/providers/signing.js";
import HttpError from "../utils/HttpError.js";

const HOUR = 60 * 60 * 1000;
const sub = (h, id) => h.subscriptions.rows.get(id);
const checkout = async (h, opts) => {
  const s = await h.startSubscription(opts);
  const r = await h.provider.simulateCheckout({ subscriptionId: s.providerSubscriptionId });
  return { s, webhook: r.webhook };
};

test("a signed delivery activates the subscription; the same delivery again is a duplicate", async () => {
  const h = await buildBillingHarness();
  const { s, webhook } = await checkout(h);
  assert.deepEqual(await h.deliver(webhook), { status: "processed" });
  assert.deepEqual(await h.deliver(webhook), { status: "duplicate" });
  assert.equal(sub(h, s.id).status, "active");
  assert.equal(h.payments.rows.size, 1);
  assert.equal(h.queueEmail.sent.length, 1);
  const row = h.webhookEvents.rows.get(webhook.headers["x-razorpay-event-id"]);
  assert.equal(row.status, "processed");
  assert.equal(row.lockedUntil, null);
});

test("tampered body, wrong or missing signature: 400 and the database is untouched", async () => {
  const h = await buildBillingHarness();
  const { s, webhook } = await checkout(h);
  const tampered = Buffer.from(webhook.rawBody.toString().replace('"active"', '"halted"'));
  const bad = [
    { rawBody: tampered, headers: webhook.headers },
    { rawBody: webhook.rawBody, headers: { ...webhook.headers, "x-razorpay-signature": "0".repeat(64) } },
    { rawBody: webhook.rawBody, headers: { ...webhook.headers, "x-razorpay-signature": undefined } },
    { rawBody: webhook.rawBody, headers: { ...webhook.headers, "x-razorpay-signature": "short" } },
    { rawBody: webhook.rawBody, headers: { ...webhook.headers, "x-razorpay-signature": hmacHex("other_secret", webhook.rawBody) } },
  ];
  for (const attempt of bad) {
    await assert.rejects(() => h.webhookService.handle(attempt), (e) => e instanceof HttpError && e.status === 400 && e.code === "WEBHOOK_SIGNATURE_INVALID");
  }
  assert.equal(h.webhookEvents.rows.size, 0);
  assert.equal(h.payments.rows.size, 0);
  assert.equal(sub(h, s.id).status, "incomplete");
});

test("no event-id header: the body hash is the id, so a replay is still a duplicate", async () => {
  const h = await buildBillingHarness();
  const { webhook } = await checkout(h);
  const headers = { "x-razorpay-signature": webhook.headers["x-razorpay-signature"] };
  assert.equal((await h.webhookService.handle({ rawBody: webhook.rawBody, headers })).status, "processed");
  assert.equal((await h.webhookService.handle({ rawBody: webhook.rawBody, headers })).status, "duplicate");
  assert.ok([...h.webhookEvents.rows.keys()][0].startsWith("body:"));
});

test("a valid but unhandled event type is stored as ignored", async () => {
  const h = await buildBillingHarness();
  const rawBody = Buffer.from(JSON.stringify({ event: "order.paid", payload: {}, created_at: 1 }));
  const headers = { "x-razorpay-signature": h.provider.signRawBody(rawBody), "x-razorpay-event-id": "evt_x" };
  assert.deepEqual(await h.webhookService.handle({ rawBody, headers }), { status: "ignored", reason: "unhandled_event" });
  assert.equal(h.webhookEvents.rows.get("evt_x").status, "ignored");
  assert.equal((await h.webhookService.handle({ rawBody, headers })).status, "duplicate");
});

test("a correctly signed body that is not JSON is ignored without storing anything", async () => {
  const h = await buildBillingHarness();
  const rawBody = Buffer.from("definitely not json");
  const r = await h.webhookService.handle({ rawBody, headers: { "x-razorpay-signature": h.provider.signRawBody(rawBody) } });
  assert.equal(r.status, "ignored");
  assert.equal(h.webhookEvents.rows.size, 0);
});

test("an event older than 48 hours is ignored as stale and changes nothing (replay guard)", async () => {
  const h = await buildBillingHarness();
  const { s, webhook } = await checkout(h);
  h.clock.advance(49 * HOUR);
  assert.deepEqual(await h.deliver(webhook), { status: "ignored", reason: "stale" });
  assert.equal(sub(h, s.id).status, "incomplete");
  assert.equal(h.payments.rows.size, 0);
});

test("another worker holds a valid lock: in_progress, nothing applied", async () => {
  const h = await buildBillingHarness();
  const { s, webhook } = await checkout(h);
  const eventId = webhook.headers["x-razorpay-event-id"];
  await h.webhookEvents.insert({ eventId, provider: "simulated", type: "subscription.activated", status: "processing", attempts: 1, lockedUntil: new Date(h.clock.now().getTime() + 30_000), payload: {}, receivedAt: h.clock.now() });
  assert.deepEqual(await h.deliver(webhook), { status: "in_progress" });
  assert.equal(sub(h, s.id).status, "incomplete");
});

test("an expired lock is taken over and processed (attempts goes up)", async () => {
  const h = await buildBillingHarness();
  const { s, webhook } = await checkout(h);
  const eventId = webhook.headers["x-razorpay-event-id"];
  await h.webhookEvents.insert({ eventId, provider: "simulated", type: "subscription.activated", status: "processing", attempts: 1, lockedUntil: new Date(h.clock.now().getTime() - 1000), payload: {}, receivedAt: h.clock.now() });
  assert.deepEqual(await h.deliver(webhook), { status: "processed" });
  assert.equal(h.webhookEvents.rows.get(eventId).attempts, 2);
  assert.equal(sub(h, s.id).status, "active");
});

test("the same delivery arriving twice at once is applied once", async () => {
  const h = await buildBillingHarness();
  const { s, webhook } = await checkout(h);
  const results = await Promise.all([h.deliver(webhook), h.deliver(webhook), h.deliver(webhook)]);
  assert.equal(results.filter((r) => r.status === "processed").length, 1);
  assert.ok(results.every((r) => ["processed", "in_progress", "duplicate"].includes(r.status)));
  assert.equal(h.payments.rows.size, 1);
  assert.equal(h.queueEmail.sent.length, 1);
  assert.equal(sub(h, s.id).status, "active");
});

test("an apply failure marks the event failed, rethrows (HTTP 500), then retryStale recovers it", async () => {
  const h = await buildBillingHarness();
  const { createWebhookService } = await import("../services/billing/webhookService.js");
  const { s, webhook } = await checkout(h);
  let broken = true;
  const flaky = async (args) => {
    if (broken) throw new Error("database exploded with secret payload details");
    return h.applyEvent(args);
  };
  const svc = createWebhookService({ provider: h.provider, webhookEvents: h.webhookEvents, applyEvent: flaky, now: h.clock.now, log: { error: (m) => h.logs.push(m), warn: () => {} } });
  await assert.rejects(() => svc.handle({ rawBody: webhook.rawBody, headers: webhook.headers }), /exploded/);
  const eventId = webhook.headers["x-razorpay-event-id"];
  assert.equal(h.webhookEvents.rows.get(eventId).status, "failed");
  assert.equal(h.webhookEvents.rows.get(eventId).lockedUntil, null);
  assert.ok(h.logs.some((l) => l.includes(eventId)));
  assert.ok(h.logs.every((l) => !l.includes("subscription.activated")), "payload must not be logged");

  broken = false;
  const summary = await svc.retryStale();
  assert.deepEqual(summary, { found: 1, processed: 1, failed: 0, skipped: 0 });
  assert.equal(h.webhookEvents.rows.get(eventId).status, "processed");
  assert.equal(sub(h, s.id).status, "active");
  assert.equal(h.payments.rows.size, 1);
});

test("retryStale gives up after 5 attempts and picks up expired locks", async () => {
  const h = await buildBillingHarness();
  const { createWebhookService } = await import("../services/billing/webhookService.js");
  const { webhook } = await checkout(h);
  const always = async () => {
    throw new Error("still broken");
  };
  const svc = createWebhookService({ provider: h.provider, webhookEvents: h.webhookEvents, applyEvent: always, now: h.clock.now, log: { error: () => {}, warn: () => {} } });
  await assert.rejects(() => svc.handle({ rawBody: webhook.rawBody, headers: webhook.headers }));
  for (let i = 0; i < 4; i += 1) assert.equal((await svc.retryStale()).failed, 1);
  const eventId = webhook.headers["x-razorpay-event-id"];
  assert.equal(h.webhookEvents.rows.get(eventId).attempts, 5);
  assert.equal((await svc.retryStale()).found, 0); // left failed for a human

  // a crashed worker: processing with an expired lock is retried
  h.webhookEvents.rows.set("evt_crash", { eventId: "evt_crash", provider: "simulated", type: "subscription.halted", status: "processing", attempts: 1, lockedUntil: new Date(h.clock.now().getTime() - 1), payload: { event: "subscription.halted", payload: {} }, receivedAt: h.clock.now() });
  const again = await svc.retryStale();
  assert.equal(again.found, 1);
});

test("an event for a subscription we never had is recorded as ignored once it is old enough", async () => {
  const h = await buildBillingHarness();
  const rawBody = Buffer.from(JSON.stringify({ event: "subscription.halted", created_at: Math.floor(h.clock.now().getTime() / 1000) - 600, payload: { subscription: { entity: { id: "sub_ghost", status: "halted" } } } }));
  const headers = { "x-razorpay-signature": h.provider.signRawBody(rawBody), "x-razorpay-event-id": "evt_ghost" };
  assert.deepEqual(await h.webhookService.handle({ rawBody, headers }), { status: "ignored", reason: "subscription_unknown" });
  assert.equal((await h.webhookService.handle({ rawBody, headers })).status, "duplicate");
});
