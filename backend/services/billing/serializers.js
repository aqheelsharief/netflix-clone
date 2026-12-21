/*
| The ONLY shapes billing data leaves the server in. Controllers and services use these, never a raw document.
| Each one is an allow-list: a field that is not named here cannot leak (provider ids, versions, userId,
| failure details, raw gateway payloads, ...).
*/
const iso = (v) => v ?? null;

export const publicPlan = (p) =>
  p && {
    code: p.code,
    name: p.name,
    pricePaise: p.pricePaise,
    currency: p.currency ?? "INR",
    maxStreams: p.maxStreams,
    maxQuality: p.maxQuality,
    rank: p.rank ?? null,
    features: p.features ?? [],
  };

export const publicSubscription = (s) =>
  s && {
    id: String(s._id ?? s.id),
    planCode: s.planCode,
    status: s.status,
    currentPeriodStart: iso(s.currentPeriodStart),
    currentPeriodEnd: iso(s.currentPeriodEnd),
    cancelAtPeriodEnd: Boolean(s.cancelAtPeriodEnd),
    pendingPlanCode: s.pendingPlanCode ?? null,
    pendingChangeAt: iso(s.pendingChangeAt),
    priceSnapshotPaise: s.priceSnapshotPaise,
    pastDueSince: iso(s.pastDueSince),
  };

export const publicEntitlement = (e) =>
  e && {
    allowed: Boolean(e.allowed),
    reason: e.reason ?? null,
    planCode: e.planCode ?? null,
    maxStreams: e.maxStreams ?? 0,
    maxQuality: e.maxQuality ?? null,
    inGrace: Boolean(e.inGrace),
    accessEndsAt: iso(e.accessEndsAt),
  };

export const publicPayment = (p) =>
  p && {
    id: String(p._id ?? p.id),
    kind: p.kind,
    planCode: p.planCode,
    amountPaise: p.amountPaise,
    refundedPaise: p.refundedPaise ?? 0,
    currency: p.currency ?? "INR",
    status: p.status,
    method: p.method ?? null,
    capturedAt: iso(p.capturedAt),
    periodStart: iso(p.periodStart),
    periodEnd: iso(p.periodEnd),
    receiptNumber: p.receiptNumber ?? null,
  };

// Input: the billingService.getReceipt() result. No tax breakdown, no GST number: this is a test-mode project.
export const publicReceipt = ({ payment, planName, period, customer }) => ({
  number: payment.receiptNumber ?? null,
  issuedAt: iso(payment.capturedAt),
  status: payment.status,
  customer: { name: customer?.name ?? null, email: customer?.email ?? null },
  plan: { code: payment.planCode, name: planName ?? payment.planCode },
  periodStart: iso(period?.start),
  periodEnd: iso(period?.end),
  amountPaise: payment.amountPaise,
  currency: payment.currency ?? "INR",
  method: payment.method ?? null,
  kind: payment.kind,
  isTestMode: true,
});

// The only thing the browser gets to open a payment window. Built from provider output plus the signed-in user.
// Never contains the key secret, the webhook secret or a signature.
export const buildCheckoutObject = ({ raw, user, plan, amountPaise, description, appName = "Netflix Clone" }) => {
  const id = raw.orderId ? { orderId: raw.orderId } : { subscriptionId: raw.subscriptionId };
  if (raw.mode === "razorpay") {
    return {
      mode: "razorpay",
      keyId: raw.keyId,
      ...id,
      amountPaise,
      currency: "INR",
      name: appName,
      description,
      prefill: { name: user?.name ?? "", email: user?.email ?? "" },
    };
  }
  return { mode: "simulated", ...id, amountPaise, currency: "INR", planName: plan.name };
};
