import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);

const { buildBillingHarness } = await import("./helpers/billingFakes.js");
const { createWebhookMiddleware, WEBHOOK_PATH } = await import("../routes/billingWebhookRoute.js");
const { createBillingLimiters } = await import("../middleware/billingLimiters.js");
const { errorHandler } = await import("../middleware/error.middleware.js");
const { default: HttpError } = await import("../utils/HttpError.js");

const HOUR = 60 * 60 * 1000;
const OK_BODY = { received: true };

const serve = async (handleWebhook, limiter) => {
  const app = express();
  app.post(WEBHOOK_PATH, ...createWebhookMiddleware({ handleWebhook, limiter }));
  app.use(express.json());
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}${WEBHOOK_PATH}`;
  const post = async (body, headers = {}) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
    const text = await r.text();
    return { status: r.status, text, json: text ? JSON.parse(text) : null };
  };
  return { post, close: () => server.close() };
};

const withHarness = async (fn, { limiter } = {}) => {
  const h = await buildBillingHarness();
  const s = await serve((args) => h.webhookService.handle(args), limiter);
  try {
    await fn(h, s);
  } finally {
    s.close();
  }
};
const checkout = async (h) => {
  const sub = await h.startSubscription({});
  const r = await h.provider.simulateCheckout({ subscriptionId: sub.providerSubscriptionId });
  return { sub, webhook: r.webhook };
};
const send = (s, webhook, over = {}) => s.post(webhook.rawBody.toString("utf8"), { ...webhook.headers, ...over });

test("processed -> 200 { received: true }; the subscription is really active", async () => {
  await withHarness(async (h, s) => {
    const { sub, webhook } = await checkout(h);
    const r = await send(s, webhook);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, OK_BODY);
    assert.equal(h.subscriptions.rows.get(sub.id).status, "active");
  });
});

test("duplicate -> identical 200 body (no hint it was a duplicate); state unchanged", async () => {
  await withHarness(async (h, s) => {
    const { webhook } = await checkout(h);
    const first = await send(s, webhook);
    const again = await send(s, webhook);
    assert.equal(again.status, 200);
    assert.equal(again.text, first.text);
    assert.equal(h.payments.rows.size, 1);
    assert.equal(h.queueEmail.sent.length, 1);
  });
});

test("the same body delivered 10 times in parallel: all 200, one payment, one email", async () => {
  await withHarness(async (h, s) => {
    const { sub, webhook } = await checkout(h);
    const results = await Promise.all(Array.from({ length: 10 }, () => send(s, webhook)));
    assert.ok(results.every((r) => r.status === 200 && r.text === JSON.stringify(OK_BODY)));
    assert.equal(h.payments.rows.size, 1);
    assert.equal(h.queueEmail.sent.length, 1);
    assert.equal(h.subscriptions.rows.get(sub.id).status, "active");
  });
});

test("ignored: unknown event type and stale (older than 48h) -> 200 same body, nothing changes", async () => {
  await withHarness(async (h, s) => {
    const body = Buffer.from(JSON.stringify({ event: "some.unknown.event", created_at: Math.floor(h.clock.now().getTime() / 1000) }));
    const unknown = await s.post(body.toString(), { "x-razorpay-signature": h.provider.signRawBody(body), "x-razorpay-event-id": "evt_unknown" });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.text, JSON.stringify(OK_BODY));

    const { sub, webhook } = await checkout(h);
    h.clock.advance(49 * HOUR);
    const stale = await send(s, webhook);
    assert.equal(stale.status, 200);
    assert.equal(stale.text, JSON.stringify(OK_BODY));
    assert.equal(h.subscriptions.rows.get(sub.id).status, "incomplete");
    assert.equal(h.payments.rows.size, 0);
  });
});

test("in_progress (another worker holds the lock) -> 200 same body", async () => {
  const s = await serve(async () => ({ status: "in_progress" }));
  try {
    const r = await s.post('{"a":1}', { "x-razorpay-signature": "x" });
    assert.equal(r.status, 200);
    assert.equal(r.text, JSON.stringify(OK_BODY));
  } finally {
    s.close();
  }
});

test("bad signature variants -> 400 WEBHOOK_SIGNATURE_INVALID and the database is untouched", async () => {
  await withHarness(async (h, s) => {
    const { webhook } = await checkout(h);
    const attempts = [
      await send(s, webhook, { "x-razorpay-signature": "0".repeat(64) }),
      await send(s, webhook, { "x-razorpay-signature": "short" }),
      await s.post(webhook.rawBody.toString().replace('"active"', '"halted"'), webhook.headers),
      await s.post(webhook.rawBody.toString(), { ...webhook.headers, "x-razorpay-signature": "" }),
    ];
    for (const r of attempts) {
      assert.equal(r.status, 400);
      assert.equal(r.json.code, "WEBHOOK_SIGNATURE_INVALID");
    }
    assert.equal(h.webhookEvents.rows.size, 0);
    assert.equal(h.payments.rows.size, 0);
  });
});

test("a valid signature over a RE-SERIALIZED body (different whitespace) is 400: raw bytes are what is verified", async () => {
  await withHarness(async (h, s) => {
    const { webhook } = await checkout(h);
    const pretty = JSON.stringify(JSON.parse(webhook.rawBody.toString()), null, 2);
    assert.notEqual(pretty, webhook.rawBody.toString());
    const r = await s.post(pretty, webhook.headers); // signature belongs to the compact bytes
    assert.equal(r.status, 400);
    assert.equal(r.json.code, "WEBHOOK_SIGNATURE_INVALID");
    // and the original bytes still work
    assert.equal((await send(s, webhook)).status, 200);
  });
});

test("signed but malformed JSON -> 400 standard error body (not a crash, nothing stored)", async () => {
  await withHarness(async (h, s) => {
    const raw = Buffer.from("{ this is not json");
    const r = await s.post(raw.toString(), { "x-razorpay-signature": h.provider.signRawBody(raw) });
    assert.equal(r.status, 400);
    assert.equal(r.json.success, false);
    assert.equal(r.json.code, "VALIDATION_ERROR");
    assert.equal(h.webhookEvents.rows.size, 0);
  });
});

test("empty body and non-JSON content type -> 400, the service is never called", async () => {
  let calls = 0;
  const s = await serve(async () => { calls += 1; return { status: "processed" }; });
  try {
    for (const [body, type] of [["", "application/json"], ["hello", "text/plain"], ['{"a":1}', "application/x-www-form-urlencoded"]]) {
      const r = await s.post(body, { "content-type": type });
      assert.equal(r.status, 400, `${type} ${body}`);
      assert.equal(r.json.code, "WEBHOOK_SIGNATURE_INVALID");
    }
    assert.equal(calls, 0);
  } finally {
    s.close();
  }
});

test("failed processing -> 500 generic message that reveals nothing; the service saw the real error", async () => {
  const s = await serve(async () => { throw new Error("db exploded: secret detail evt_123"); });
  try {
    const r = await s.post('{"a":1}', { "x-razorpay-signature": "x" });
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { success: false, message: "Webhook processing failed" });
    assert.ok(!r.text.includes("secret detail") && !r.text.includes("evt_123"));
  } finally {
    s.close();
  }
});

test("a real apply failure: row is marked failed, route answers 500, a later retry of the same event succeeds", async () => {
  await withHarness(async (h, s) => {
    const { sub, webhook } = await checkout(h);
    const original = h.payments.insert;
    h.payments.insert = async () => { throw new Error("temporary db error"); };
    const fail = await send(s, webhook);
    h.payments.insert = original;
    assert.equal(fail.status, 500);
    assert.deepEqual(fail.json, { success: false, message: "Webhook processing failed" });
    assert.equal(h.webhookEvents.rows.get(webhook.headers["x-razorpay-event-id"]).status, "failed");
    const retry = await send(s, webhook);
    assert.equal(retry.status, 200);
    assert.equal(h.subscriptions.rows.get(sub.id).status, "active");
    assert.equal(h.payments.rows.size, 1);
  });
});

test("an HttpError(5xx) from the service is still the generic 500, never its own message", async () => {
  const s = await serve(async () => { throw new HttpError(503, "internal pool detail", "X"); });
  try {
    const r = await s.post('{"a":1}', { "x-razorpay-signature": "x" });
    assert.equal(r.status, 500);
    assert.ok(!r.text.includes("pool"));
  } finally {
    s.close();
  }
});

test("webhookFailures limiter counts only rejected calls: good events are never throttled", async () => {
  const limiter = createBillingLimiters({ webhookFailures: { limit: 3 } }).webhookFailures;
  await withHarness(async (h, s) => {
    const { webhook } = await checkout(h);
    for (let i = 0; i < 8; i += 1) assert.equal((await send(s, webhook)).status, 200, `good call ${i}`);
    const bad = { "x-razorpay-signature": "0".repeat(64) };
    for (let i = 0; i < 3; i += 1) assert.equal((await s.post('{"a":1}', bad)).status, 400);
    const blocked = await s.post('{"a":1}', bad);
    assert.equal(blocked.status, 429);
  }, { limiter });
});

test("guard proof: with express.json() mounted BEFORE the webhook the same signed request fails (400); with the right order it passes", async () => {
  const h = await buildBillingHarness();
  const sub = await h.startSubscription({});
  const { webhook } = await h.provider.simulateCheckout({ subscriptionId: sub.providerSubscriptionId });
  const build = async (jsonFirst) => {
    const app = express();
    if (jsonFirst) app.use(express.json());
    app.post(WEBHOOK_PATH, ...createWebhookMiddleware({ handleWebhook: (a) => h.webhookService.handle(a) }));
    if (!jsonFirst) app.use(express.json());
    app.use(errorHandler);
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    return server;
  };
  const wrong = await build(true);
  const right = await build(false);
  try {
    const hit = (s) => fetch(`http://127.0.0.1:${s.address().port}${WEBHOOK_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...webhook.headers }, body: webhook.rawBody.toString("utf8") });
    assert.equal((await hit(wrong)).status, 400);
    assert.equal((await hit(right)).status, 200);
  } finally {
    wrong.close();
    right.close();
  }
});

test("oversized body (>1 MB) -> 413 through the same middleware chain", async () => {
  const s = await serve(async () => ({ status: "processed" }));
  try {
    const r = await s.post(JSON.stringify({ x: "a".repeat(1_100_000) }), { "x-razorpay-signature": "x" });
    assert.equal(r.status, 413);
  } finally {
    s.close();
  }
});
