/*
  Builders for NORMALIZED billing events (the shape provider.parseWebhook returns) used by the scripts that
  create or change subscriptions without a gateway: grantPlan and seedBillingDemo. Everything still goes through
  applyEvent, so the transition rules, receipts and numbering are the real ones.
*/
const epoch = (d) => new Date(d).getTime();

const notesFor = (sub) => ({ appSubscriptionId: String(sub._id), userId: String(sub.userId), planCode: sub.planCode });

const paymentFor = ({ id, amountPaise, status = "captured", at, invoiceId = null }) =>
  id
    ? {
        providerPaymentId: id, providerOrderId: null, providerInvoiceId: invoiceId, amountPaise, currency: "INR", status, method: "card",
        failureCode: status === "failed" ? "BAD_REQUEST_ERROR" : null, failureReason: status === "failed" ? "Payment failed (demo)" : null,
        capturedAt: status === "captured" ? new Date(at) : null,
      }
    : null;

// type: subscription.activated | subscription.charged | payment.failed
export const buildEvent = ({ type, eventId, at, sub, plan, start, end, paymentId = null, amountPaise, status = "active", paidCount = 1, invoiceId = null, paymentStatus = "captured" }) => ({
  eventId,
  type,
  createdAt: new Date(at),
  providerSubscriptionId: sub.providerSubscriptionId,
  notes: notesFor(sub),
  payment: paymentFor({ id: paymentId, amountPaise: amountPaise ?? plan.pricePaise, status: paymentStatus, at, invoiceId }),
  subscription: {
    status,
    currentStart: new Date(start),
    currentEnd: new Date(end),
    ...(plan?.razorpayPlanId ? { providerPlanId: plan.razorpayPlanId } : {}),
    paidCount,
  },
  refund: null,
});

// The same event the maintenance sweep builds for a lapsed subscription.
export const buildSweepEvent = ({ sub, action, at }) => ({
  eventId: `sweep:${sub._id}:${action}:${epoch(sub.currentPeriodEnd)}`,
  type: `internal.${action}`,
  createdAt: new Date(at),
  providerSubscriptionId: sub.providerSubscriptionId ?? null,
  notes: { appSubscriptionId: String(sub._id) },
  payment: null,
  subscription: null,
  refund: null,
});

// Creates the local incomplete row (what billingService.subscribe does before the gateway call), with a fake gateway id.
export const insertIncomplete = async ({ subscriptions, userId, plan, providerSubscriptionId, at }) =>
  subscriptions.insert({
    userId, planCode: plan.code, priceSnapshotPaise: plan.pricePaise, status: "incomplete", isLive: true, provider: "simulated",
    providerSubscriptionId, currentPeriodStart: null, currentPeriodEnd: null, pastDueSince: null, cancelAtPeriodEnd: false,
    canceledAt: null, endedAt: null, pendingPlanCode: null, pendingChangeAt: null, lastEventAt: null, createdAt: new Date(at),
  });
