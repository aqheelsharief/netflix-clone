/*
| Rebuilds the simulated gateway's copy of a subscription from OUR database, so cancel / plan change / the simulate
| buttons keep working after a server restart (the fake gateway keeps its objects in memory only).
| Only subscriptions that were created by the simulated provider are restored; anything else is "unknown".
| The restored copy is the gateway-side view of what we have stored; it is not a new source of truth.
*/
const GATEWAY_STATUS = Object.freeze({
  incomplete: "created",
  active: "active",
  past_due: "pending",
  canceled: "cancelled",
  expired: "expired",
});

const planIdFor = (plan, code) => plan?.razorpayPlanId ?? `plan_sim_${code}`;

export const createSimulatedRestore = ({ subscriptions, plans, payments }) => async (providerSubscriptionId) => {
  const sub = await subscriptions.findByProviderId(providerSubscriptionId);
  if (!sub || sub.provider !== "simulated") return null;
  const [plan, pending, paymentRows] = await Promise.all([
    plans.findByCode(sub.planCode),
    sub.pendingPlanCode ? plans.findByCode(sub.pendingPlanCode) : null,
    payments.listBySubscription(sub._id),
  ]);
  const paidCount = paymentRows.filter((p) => p.status === "captured" && (p.kind === "initial" || p.kind === "renewal")).length;
  const date = (d) => (d ? new Date(d) : null);
  return {
    planId: planIdFor(plan, sub.planCode),
    amountPaise: sub.priceSnapshotPaise,
    status: GATEWAY_STATUS[sub.status] ?? "created",
    currentStart: date(sub.currentPeriodStart),
    currentEnd: date(sub.currentPeriodEnd),
    paidCount,
    endedAt: date(sub.endedAt),
    cancelAtCycleEnd: Boolean(sub.cancelAtPeriodEnd),
    scheduledPlanId: pending ? planIdFor(pending, sub.pendingPlanCode) : null,
    notes: { appSubscriptionId: String(sub._id), userId: String(sub.userId), planCode: sub.planCode },
  };
};
