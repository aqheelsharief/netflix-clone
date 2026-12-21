/*
| Razorpay (TEST mode) adapter. Talks to the REST API directly with Node's built-in fetch, so there is no SDK
| to install. Every call has a 10 s timeout. All Razorpay failures leave this file as ONE error:
| HttpError(502, "Payment provider error", PAYMENT_PROVIDER_ERROR). The gateway's own text is logged on the
| server (code + description only, never keys or headers) and never sent to the client.
|
| Verified against the Razorpay docs (Dec 2026):
|  - create subscription: plan_id + total_count required, notes up to 15 pairs.
|  - cancel: POST /v1/subscriptions/:id/cancel { cancel_at_cycle_end }. The docs describe NO way to revoke a
|    scheduled cancel, so capabilities.revokeScheduledCancel is false and resumeSubscription refuses.
|  - update plan: PATCH /v1/subscriptions/:id { plan_id, schedule_change_at: "now" | "cycle_end" }.
|    Not allowed for UPI or emandate subscriptions; only for authenticated/active ones; in TEST mode it also
|    fails once any charge beyond the first authorization payment has happened. Immediate change is NOT used
|    (we charge proration through a one-off order instead, doc 1 D14), so only cycle_end is called.
*/
import HttpError from "../../../utils/HttpError.js";
import { env } from "../../../config/env.js";
import { checkoutSigningString, sha256Hex, verifyCheckoutSignature, verifyWebhookSignature } from "./signing.js";
import { normalizePayment, normalizeRazorpayEvent, normalizeSubscription } from "./normalize.js";

const TOTAL_COUNT = 120; // 10 years of monthly cycles; the API allows up to 100 years
const TIMEOUT_MS = 10_000;

// Default HTTP client. Tests inject their own (method, path, body) => json.
export const createRazorpayHttp = ({
  keyId,
  keySecret,
  baseUrl = "https://api.razorpay.com",
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_MS,
}) => {
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
  return async (method, path, body) => {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: { authorization, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!response.ok) {
      const error = new Error(`razorpay ${response.status}`);
      error.status = response.status;
      error.gatewayCode = json?.error?.code;
      error.gatewayDescription = json?.error?.description;
      throw error;
    }
    return json;
  };
};

const providerError = () => new HttpError(502, "Payment provider error", "PAYMENT_PROVIDER_ERROR");

export const createRazorpayProvider = ({
  http,
  keyId = env.RAZORPAY_KEY_ID,
  keySecret = env.RAZORPAY_KEY_SECRET,
  webhookSecret = env.RAZORPAY_WEBHOOK_SECRET,
  log = console,
} = {}) => {
  const client = http ?? createRazorpayHttp({ keyId, keySecret });

  // Runs one gateway call. `notFoundIsNull` turns a 404 into null (used by the fetch methods).
  const call = async (operation, fn, { notFoundIsNull = false } = {}) => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (notFoundIsNull && error?.status === 404) return null;
      log.error(
        `[razorpay] ${operation} failed: status=${error?.status ?? "none"} code=${error?.gatewayCode ?? "-"} ` +
          `description=${error?.gatewayDescription ?? error?.message ?? "-"}`,
      );
      throw providerError();
    }
  };

  const subscriptionSnapshot = (json) => normalizeSubscription(json);

  return {
    name: "razorpay",
    capabilities: Object.freeze({ revokeScheduledCancel: false, changePlanAtCycleEnd: true, immediatePlanChange: false }),

    // Razorpay plans cannot be edited, so a price change means a NEW plan (scripts/seedPlans.js decides when).
    ensurePlan: ({ code, name, pricePaise }) =>
      call("ensurePlan", async () => {
        const json = await client("POST", "/v1/plans", {
          period: "monthly",
          interval: 1,
          item: { name: `${name} (monthly)`, amount: pricePaise, currency: "INR" },
          notes: { planCode: code },
        });
        return { providerPlanId: json.id };
      }),

    createSubscription: ({ plan, providerPlanId, appSubscriptionId, userId }) =>
      call("createSubscription", async () => {
        const json = await client("POST", "/v1/subscriptions", {
          plan_id: providerPlanId,
          total_count: TOTAL_COUNT,
          customer_notify: true,
          notes: { appSubscriptionId: String(appSubscriptionId), userId: String(userId), planCode: plan.code },
        });
        // Only the PUBLIC key id goes to the browser. The key secret never leaves this file.
        return { providerSubscriptionId: json.id, checkout: { mode: "razorpay", keyId, subscriptionId: json.id } };
      }),

    // The public checkout parameters of an existing subscription (a user who comes back to finish paying).
    buildCheckout: (providerSubscriptionId) => ({ mode: "razorpay", keyId, subscriptionId: providerSubscriptionId }),

    // One-off order for the upgrade proration. Razorpay's smallest order is 100 paise.
    createOrder: async ({ amountPaise, receipt, notes = {} }) => {
      // A bad amount is OUR bug, not a gateway failure: reject before calling out, never as a 502.
      if (!Number.isInteger(amountPaise) || amountPaise < 100) throw new TypeError("amountPaise must be an integer >= 100");
      return call("createOrder", async () => {
        const json = await client("POST", "/v1/orders", {
          amount: amountPaise,
          currency: "INR",
          receipt: String(receipt).slice(0, 40),
          notes,
        });
        return {
          providerOrderId: json.id,
          checkout: { mode: "razorpay", keyId, orderId: json.id, amountPaise, currency: "INR" },
        };
      });
    },

    fetchSubscription: (id) =>
      call("fetchSubscription", async () => subscriptionSnapshot(await client("GET", `/v1/subscriptions/${encodeURIComponent(id)}`)), {
        notFoundIsNull: true,
      }),

    fetchPayment: (id) =>
      call("fetchPayment", async () => normalizePayment(await client("GET", `/v1/payments/${encodeURIComponent(id)}`)), {
        notFoundIsNull: true,
      }),

    // Payments of a subscription, via its invoices (an invoice carries payment_id). Capped at 50.
    listSubscriptionPayments: (id) =>
      call("listSubscriptionPayments", async () => {
        const invoices = await client("GET", `/v1/invoices?subscription_id=${encodeURIComponent(id)}&count=50`);
        const payments = [];
        for (const invoice of invoices?.items ?? []) {
          if (!invoice?.payment_id) continue;
          const payment = normalizePayment(await client("GET", `/v1/payments/${encodeURIComponent(invoice.payment_id)}`));
          if (payment) payments.push({ ...payment, providerInvoiceId: payment.providerInvoiceId ?? invoice.id ?? null });
        }
        return payments;
      }),

    cancelSubscription: (id, { atCycleEnd }) =>
      call("cancelSubscription", async () =>
        subscriptionSnapshot(
          await client("POST", `/v1/subscriptions/${encodeURIComponent(id)}/cancel`, { cancel_at_cycle_end: Boolean(atCycleEnd) }),
        ),
      ),

    // Only a cycle-end change is ever requested (a downgrade). See the header comment for the limits.
    changePlan: (id, { providerPlanId, atCycleEnd }) =>
      call("changePlan", async () =>
        subscriptionSnapshot(
          await client("PATCH", `/v1/subscriptions/${encodeURIComponent(id)}`, {
            plan_id: providerPlanId,
            schedule_change_at: atCycleEnd ? "cycle_end" : "now",
          }),
        ),
      ),

    resumeSubscription: async () => {
      throw new HttpError(400, "This payment provider cannot undo a scheduled cancellation", "INVALID_PLAN_CHANGE");
    },

    verifyCheckoutSignature: (fields) => verifyCheckoutSignature(keySecret, fields),
    verifyWebhookSignature: (rawBody, signature) => verifyWebhookSignature(webhookSecret, rawBody, signature),

    // `headers` are Express's, so already lower-case. The event id is the idempotency key.
    parseWebhook: (rawBody, headers = {}) => {
      const bytes = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ""));
      let body;
      try {
        body = JSON.parse(bytes.toString("utf8"));
      } catch {
        return null;
      }
      const headerId = headers["x-razorpay-event-id"];
      const eventId = typeof headerId === "string" && headerId ? headerId : `body:${sha256Hex(bytes)}`;
      return normalizeRazorpayEvent(body, { eventId });
    },
  };
};

export { checkoutSigningString };
