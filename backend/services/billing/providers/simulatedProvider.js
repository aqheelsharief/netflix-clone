/*
| A fake payment gateway that lives in memory and speaks Razorpay's language: the same ids shapes, the same
| webhook JSON, the same HMAC signatures. It exists so the WHOLE billing system (checkout, webhooks, renewals,
| failures, cancellations, reconciliation) can be run and tested with no account and no internet.
|
| It signs its own webhooks with SIMULATED_WEBHOOK_SECRET and verifies them with the same code the Razorpay
| provider uses. Nothing here is reachable in production: the factory refuses to build with an empty secret,
| and getProvider() refuses simulated mode in production without an explicit secret (env check).
|
| State is per process and lost on restart. So that the app keeps working after a restart, an ACTION on a
| subscription the gateway no longer holds (cancel, plan change, resume, any simulate call) rebuilds it from our
| own database through the `restore` hook (see simulatedRestore.js). Read-only calls (fetchSubscription,
| listSubscriptionPayments) do NOT restore: a subscription that was never touched since the restart is still
| "unknown", and reconciliation reports that as `provider_unknown`, it does not delete.
*/
import crypto from "node:crypto";
import HttpError from "../../../utils/HttpError.js";
import { addBillingPeriod } from "../pure.js";
import { signCheckout, verifyCheckoutSignature, verifyWebhookSignature, hmacHex, sha256Hex } from "./signing.js";
import { normalizePayment, normalizeRazorpayEvent, normalizeSubscription } from "./normalize.js";

const unix = (date) => Math.floor(date.getTime() / 1000);
const providerError = () => new HttpError(502, "Payment provider error", "PAYMENT_PROVIDER_ERROR");

export const createSimulatedProvider = ({
  secret,
  now = () => new Date(), // the one place the real clock is wired in; tests inject a fixed one
  keyId = "sim_key_id",
  random = () => crypto.randomBytes(6).toString("hex"),
  restore = null, // async (providerSubscriptionId) -> gateway-side fields | null (see simulatedRestore.js)
} = {}) => {
  if (!secret) throw new Error("The simulated payment provider needs a webhook secret");

  const plans = new Map();
  const subscriptions = new Map();
  const payments = new Map();
  const orders = new Map();
  const newId = (prefix) => `${prefix}_${random()}`;

  // ---- Razorpay-shaped entities ----
  const subEntity = (s) => ({
    id: s.id,
    entity: "subscription",
    plan_id: s.planId,
    status: s.status,
    current_start: s.currentStart ? unix(s.currentStart) : null,
    current_end: s.currentEnd ? unix(s.currentEnd) : null,
    paid_count: s.paidCount,
    ended_at: s.endedAt ? unix(s.endedAt) : null,
    has_scheduled_changes: Boolean(s.scheduledPlanId),
    notes: s.notes,
  });
  const payEntity = (p) => ({
    id: p.id,
    entity: "payment",
    amount: p.amountPaise,
    currency: "INR",
    status: p.status,
    order_id: p.orderId ?? null,
    invoice_id: p.invoiceId ?? null,
    method: p.method,
    error_code: p.errorCode ?? null,
    error_description: p.errorDescription ?? null,
    notes: p.notes ?? [],
    created_at: unix(p.createdAt),
  });

  const signRawBody = (rawBody) => hmacHex(secret, rawBody);

  // Builds { rawBody, headers } exactly like a delivery from the gateway.
  const buildWebhook = (event, { subscription, payment } = {}) => {
    const payload = {};
    if (subscription) payload.subscription = { entity: subEntity(subscription) };
    if (payment) payload.payment = { entity: payEntity(payment) };
    const rawBody = Buffer.from(JSON.stringify({ entity: "event", account_id: "acc_simulated", event, payload, created_at: unix(now()) }));
    return {
      rawBody,
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": signRawBody(rawBody),
        "x-razorpay-event-id": newId("sim_evt"),
      },
    };
  };

  let restoreHook = restore;
  const restoring = new Map(); // one rebuild at a time per id
  const rebuild = async (id) => {
    if (!restoreHook || typeof id !== "string" || !id) return null;
    if (!restoring.has(id)) {
      restoring.set(
        id,
        (async () => {
          const fields = await restoreHook(id);
          if (!fields) return null;
          if (!subscriptions.has(id)) subscriptions.set(id, { id, ...fields });
          return subscriptions.get(id);
        })().finally(() => restoring.delete(id)),
      );
    }
    return restoring.get(id);
  };
  const requireSubscription = async (id) => {
    const s = subscriptions.get(id) ?? (await rebuild(id));
    if (!s) throw providerError();
    return s;
  };
  const peekSubscription = (id) => {
    const s = subscriptions.get(id);
    if (!s) throw providerError();
    return s;
  };
  const snapshot = (s) => normalizeSubscription(subEntity(s));

  const makePayment = ({ amountPaise, status, orderId = null, invoiceId = null, notes = [], method = "card" }) => {
    const failed = status === "failed";
    const payment = {
      id: newId("pay_sim"),
      amountPaise,
      status,
      orderId,
      invoiceId,
      method,
      notes,
      errorCode: failed ? "BAD_REQUEST_ERROR" : null,
      errorDescription: failed ? "Payment failed (simulated)" : null,
      createdAt: now(),
      subscriptionId: null,
    };
    payments.set(payment.id, payment);
    return payment;
  };

  const provider = {
    name: "simulated",
    capabilities: Object.freeze({ revokeScheduledCancel: true, changePlanAtCycleEnd: true, immediatePlanChange: true }),

    ensurePlan: async ({ code, name, pricePaise }) => {
      const id = newId("plan_sim");
      plans.set(id, { id, code, name, pricePaise });
      return { providerPlanId: id };
    },

    createSubscription: async ({ plan, providerPlanId, appSubscriptionId, userId }) => {
      const id = newId("sub_sim");
      subscriptions.set(id, {
        id,
        planId: providerPlanId ?? `plan_sim_${plan.code}`,
        amountPaise: plan.pricePaise,
        status: "created",
        currentStart: null,
        currentEnd: null,
        paidCount: 0,
        endedAt: null,
        cancelAtCycleEnd: false,
        scheduledPlanId: null,
        notes: { appSubscriptionId: String(appSubscriptionId), userId: String(userId), planCode: plan.code },
      });
      return { providerSubscriptionId: id, checkout: { mode: "simulated", keyId, subscriptionId: id } };
    },

    buildCheckout: (providerSubscriptionId) => ({ mode: "simulated", keyId, subscriptionId: providerSubscriptionId }),

    createOrder: async ({ amountPaise, receipt, notes = {} }) => {
      if (!Number.isInteger(amountPaise) || amountPaise < 100) throw new TypeError("amountPaise must be an integer >= 100");
      const id = newId("order_sim");
      orders.set(id, { id, amountPaise, receipt: String(receipt).slice(0, 40), notes });
      return { providerOrderId: id, checkout: { mode: "simulated", keyId, orderId: id, amountPaise, currency: "INR" } };
    },

    fetchSubscription: async (id) => (subscriptions.has(id) ? snapshot(subscriptions.get(id)) : null),
    fetchPayment: async (id) => (payments.has(id) ? normalizePayment(payEntity(payments.get(id))) : null),
    listSubscriptionPayments: async (id) =>
      [...payments.values()].filter((p) => p.subscriptionId === id).map((p) => normalizePayment(payEntity(p))),

    cancelSubscription: async (id, { atCycleEnd }) => {
      const s = await requireSubscription(id);
      if (["cancelled", "expired", "completed"].includes(s.status)) throw providerError();
      if (atCycleEnd) {
        if (s.status !== "active") throw providerError(); // like the real API: needs a running cycle
        s.cancelAtCycleEnd = true;
      } else {
        s.status = "cancelled";
        s.endedAt = now();
      }
      return snapshot(s);
    },

    changePlan: async (id, { providerPlanId, atCycleEnd }) => {
      const s = await requireSubscription(id);
      if (!["authenticated", "active"].includes(s.status)) throw providerError();
      if (atCycleEnd) s.scheduledPlanId = providerPlanId;
      else s.planId = providerPlanId;
      return snapshot(s);
    },

    resumeSubscription: async (id) => {
      const s = await requireSubscription(id);
      if (s.status !== "active" || !s.cancelAtCycleEnd) {
        throw new HttpError(400, "There is no scheduled cancellation to undo", "INVALID_PLAN_CHANGE");
      }
      s.cancelAtCycleEnd = false;
      return snapshot(s);
    },

    verifyCheckoutSignature: (fields) => verifyCheckoutSignature(secret, fields),
    verifyWebhookSignature: (rawBody, signature) => verifyWebhookSignature(secret, rawBody, signature),
    signRawBody,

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

    // ================= simulation controls (only the simulated provider has these) =================

    /*
    | The user "pays" in the fake checkout. Pass { subscriptionId } for the plan purchase or { orderId } for an
    | upgrade proration. Returns what the browser would get from Razorpay Checkout (checkoutFields, signed with
    | the same rule the real one uses; null on failure) plus the webhook the gateway would send.
    */
    simulateCheckout: async ({ subscriptionId, orderId, outcome = "success", method = "card" }) => {
      const succeeded = outcome === "success";
      if (subscriptionId) {
        const s = await requireSubscription(subscriptionId);
        if (!["created", "authenticated"].includes(s.status)) throw providerError();
        const payment = makePayment({ amountPaise: s.amountPaise, status: succeeded ? "captured" : "failed", method });
        payment.subscriptionId = s.id;
        if (!succeeded) {
          return {
            payment: normalizePayment(payEntity(payment)),
            checkoutFields: null,
            webhook: buildWebhook("payment.failed", { subscription: s, payment }),
          };
        }
        const start = now();
        s.status = "active";
        s.currentStart = start;
        s.currentEnd = addBillingPeriod(start);
        s.paidCount = 1;
        return {
          payment: normalizePayment(payEntity(payment)),
          checkoutFields: {
            razorpay_payment_id: payment.id,
            razorpay_subscription_id: s.id,
            razorpay_signature: signCheckout(secret, { kind: "subscription", paymentId: payment.id, subscriptionId: s.id }),
          },
          webhook: buildWebhook("subscription.activated", { subscription: s, payment }),
        };
      }
      const order = orders.get(orderId);
      if (!order) throw providerError();
      const payment = makePayment({ amountPaise: order.amountPaise, status: succeeded ? "captured" : "failed", orderId: order.id, notes: order.notes, method });
      return {
        payment: normalizePayment(payEntity(payment)),
        checkoutFields: succeeded
          ? {
              razorpay_payment_id: payment.id,
              razorpay_order_id: order.id,
              razorpay_signature: signCheckout(secret, { kind: "order", paymentId: payment.id, orderId: order.id }),
            }
          : null,
        // A stand-alone payment event: no subscription entity, the order's notes carry the link back to us.
        webhook: buildWebhook(succeeded ? "payment.captured" : "payment.failed", { payment }),
      };
    },

    simulatePaymentSuccess: async (subscriptionId) => (await provider.simulateCheckout({ subscriptionId, outcome: "success" })).webhook,
    simulatePaymentFailure: async (subscriptionId) => (await provider.simulateCheckout({ subscriptionId, outcome: "failure" })).webhook,

    // The renewal charge succeeds: new period, scheduled plan change (if any) applies.
    simulateRenewal: async (subscriptionId) => {
      const s = await requireSubscription(subscriptionId);
      if (!["active", "pending"].includes(s.status)) throw providerError();
      const start = s.currentEnd ?? now();
      if (s.scheduledPlanId) {
        s.planId = s.scheduledPlanId;
        s.scheduledPlanId = null;
      }
      const payment = makePayment({ amountPaise: s.amountPaise, status: "captured", invoiceId: newId("inv_sim") });
      payment.subscriptionId = s.id;
      s.status = "active";
      s.currentStart = start;
      s.currentEnd = addBillingPeriod(start);
      s.paidCount += 1;
      return buildWebhook("subscription.charged", { subscription: s, payment });
    },

    // The renewal charge fails: the gateway marks the subscription pending and sends payment.failed.
    simulateRenewalFailure: async (subscriptionId) => {
      const s = await requireSubscription(subscriptionId);
      if (!["active", "pending"].includes(s.status)) throw providerError();
      const payment = makePayment({ amountPaise: s.amountPaise, status: "failed", invoiceId: newId("inv_sim") });
      payment.subscriptionId = s.id;
      s.status = "pending";
      return buildWebhook("payment.failed", { subscription: s, payment });
    },

    // Retries are exhausted.
    simulateHalt: async (subscriptionId) => {
      const s = await requireSubscription(subscriptionId);
      s.status = "halted";
      return buildWebhook("subscription.halted", { subscription: s });
    },

    // The cycle-end cancel finally happens, or an immediate cancel from the "dashboard".
    simulateCancel: async (subscriptionId) => {
      const s = await requireSubscription(subscriptionId);
      s.status = "cancelled";
      s.endedAt = now();
      return buildWebhook("subscription.cancelled", { subscription: s });
    },

    // Changes the gateway's state WITHOUT sending a webhook: how a test (or you) creates drift for reconciliation.
    forceDrift: (subscriptionId, patch) => {
      const s = peekSubscription(subscriptionId);
      Object.assign(s, patch);
      return snapshot(s);
    },

    // Wired by the container: lets the gateway rebuild a subscription from our database after a restart.
    setRestore: (fn) => {
      restoreHook = fn;
    },

    reset: () => {
      plans.clear();
      subscriptions.clear();
      payments.clear();
      orders.clear();
    },
  };
  return provider;
};
