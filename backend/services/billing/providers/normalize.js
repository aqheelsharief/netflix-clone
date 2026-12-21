/*
| Turns Razorpay-shaped payloads (real ones, and the simulated provider's, which copies the shape) into the
| ONE internal shape the rest of the billing code understands. No I/O.
|
| Normalized event:
|   { eventId, type, createdAt: Date|null, providerSubscriptionId: string|null, notes: {},
|     payment: {...}|null, subscription: {...}|null, refund: {...}|null }
|
| Built from the Razorpay docs (Subscriptions Webhook Events, Create/Update/Cancel Subscription, Test
| Subscriptions, checked Dec 2026): a payload holds the subscription entity plus a payment entity when a
| payment attempt was made; `notes` can be an object or an empty array; subscription.pending/updated/
| authenticated/paused/resumed are NOT turned into events (they are stored as "ignored").
|
| NOT confirmed in the docs: whether a stand-alone payment.captured / payment.failed carries a subscription
| id or the order's notes. So the event keeps payment.providerOrderId and notes.appSubscriptionId, and the
| billing service (stage 5) falls back to them when providerSubscriptionId is null.
*/
import { PAYMENT_METHODS, PAYMENT_STATUS } from "../../../config/constants.js";

// Razorpay event name -> ours. Only these are acted on; everything else returns null.
export const HANDLED_EVENTS = Object.freeze([
  "subscription.activated",
  "subscription.charged",
  "subscription.halted",
  "subscription.cancelled",
  "subscription.completed",
  "payment.captured",
  "payment.failed",
  "refund.processed",
]);

const unixToDate = (seconds) => (Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null);
const str = (value) => (typeof value === "string" && value ? value : null);
const num = (value) => (Number.isFinite(value) ? value : null);

// Razorpay sends [] when there are no notes. Values are kept as strings only.
export const normalizeNotes = (notes) => {
  if (!notes || typeof notes !== "object" || Array.isArray(notes)) return {};
  return Object.fromEntries(Object.entries(notes).filter(([, v]) => typeof v === "string" || typeof v === "number").map(([k, v]) => [k, String(v)]));
};

const PAYMENT_STATUSES = Object.values(PAYMENT_STATUS);

export const normalizePayment = (entity) => {
  if (!entity || typeof entity !== "object" || !str(entity.id)) return null;
  const status = PAYMENT_STATUSES.includes(entity.status) ? entity.status : null;
  return {
    providerPaymentId: entity.id,
    providerOrderId: str(entity.order_id),
    providerInvoiceId: str(entity.invoice_id),
    amountPaise: Number.isInteger(entity.amount) ? entity.amount : null,
    currency: str(entity.currency) ?? "INR",
    status,
    // Only methods the Payment model accepts. Never the card, VPA or any other detail.
    method: PAYMENT_METHODS.includes(entity.method) ? entity.method : null,
    failureCode: str(entity.error_code),
    failureReason: str(entity.error_description),
    capturedAt: status === "captured" ? unixToDate(entity.created_at) : null,
  };
};

export const normalizeSubscription = (entity) => {
  if (!entity || typeof entity !== "object" || !str(entity.id)) return null;
  return {
    providerSubscriptionId: entity.id,
    status: str(entity.status),
    currentStart: unixToDate(entity.current_start),
    currentEnd: unixToDate(entity.current_end),
    providerPlanId: str(entity.plan_id),
    paidCount: num(entity.paid_count),
    endedAt: unixToDate(entity.ended_at),
    // true while a plan change is queued for the cycle end (the plan id still shows the old plan until then)
    hasScheduledChanges: entity.has_scheduled_changes === true,
    notes: normalizeNotes(entity.notes),
  };
};

export const normalizeRefund = (entity) => {
  if (!entity || typeof entity !== "object" || !str(entity.id)) return null;
  return {
    providerRefundId: entity.id,
    providerPaymentId: str(entity.payment_id),
    amountPaise: Number.isInteger(entity.amount) ? entity.amount : null,
  };
};

// `body` is the parsed webhook JSON. Returns null for event types we do not act on.
export const normalizeRazorpayEvent = (body, { eventId }) => {
  const type = body?.event;
  if (!HANDLED_EVENTS.includes(type)) return null;
  const payload = body.payload ?? {};
  const subEntity = payload.subscription?.entity ?? null;
  const payEntity = payload.payment?.entity ?? null;
  const subscription = normalizeSubscription(subEntity);
  const payment = normalizePayment(payEntity);

  return {
    eventId,
    type,
    createdAt: unixToDate(body.created_at),
    providerSubscriptionId: subscription?.providerSubscriptionId ?? str(payEntity?.subscription_id),
    // Subscription notes first, payment notes win (an upgrade order marks its payment with kind: "upgrade").
    notes: { ...normalizeNotes(subEntity?.notes), ...normalizeNotes(payEntity?.notes) },
    payment,
    // The subscription part of the event (period, paid count, plan id). Not the whole entity: no notes, no urls.
    subscription: subscription
      ? {
          status: subscription.status,
          currentStart: subscription.currentStart,
          currentEnd: subscription.currentEnd,
          providerPlanId: subscription.providerPlanId,
          paidCount: subscription.paidCount,
        }
      : null,
    refund: normalizeRefund(payload.refund?.entity),
  };
};
