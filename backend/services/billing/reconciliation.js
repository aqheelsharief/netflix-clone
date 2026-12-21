/*
| Reconciliation: when a webhook is lost, late or rejected, compare OUR rows with the gateway and repair.
|
|  diffSubscription(...)   PURE. Local + remote data in, a list of findings out. No I/O, no clock.
|  createReconciliation()  the runner: fetch one subscription at a time, diff, then act.
|
| Repairs go through applyEvent (source "reconcile") with synthetic events whose ids are
| reconcile:<paymentId>:<type>, and emails dedupe on payment-based keys, so a webhook that shows up later
| cannot double anything. Money is never edited automatically (amount_mismatch is only flagged).
*/
const ENDED_REMOTE = new Set(["cancelled", "completed", "halted", "expired"]);
const RANK = { created: 0, authorized: 1, failed: 1, captured: 2, refunded: 3 };
const ms = (d) => (d instanceof Date ? d.getTime() : typeof d === "number" ? d : null);
const END_EVENT = { cancelled: "subscription.cancelled", expired: "subscription.cancelled", completed: "subscription.completed", halted: "subscription.halted" };
const byCapturedAt = (a, b) => (ms(a.capturedAt) ?? 0) - (ms(b.capturedAt) ?? 0);

export const diffSubscription = ({ local, localPayments = [], remote, remotePayments = [], plansByProviderId = {}, now }) => {
  if (!remote) return [{ kind: "provider_unknown" }];
  const findings = [];
  const covered = new Set();
  const nowMs = ms(now);
  const localById = new Map(localPayments.filter((p) => p.providerPaymentId).map((p) => [p.providerPaymentId, p]));
  const captured = remotePayments.filter((p) => p.status === "captured").sort(byCapturedAt);
  const live = Boolean(local.isLive);
  const remoteEnded = ENDED_REMOTE.has(remote.status);

  for (const rp of remotePayments) {
    const lp = localById.get(rp.providerPaymentId);
    if (lp && Number.isInteger(rp.amountPaise) && lp.amountPaise !== rp.amountPaise) {
      findings.push({ kind: "amount_mismatch", providerPaymentId: rp.providerPaymentId, localPaise: lp.amountPaise, remotePaise: rp.amountPaise });
    }
  }

  // The gateway ended it but we still think it is live. A cancel we scheduled ourselves is "as expected".
  if (live && remoteEnded) {
    const expectedCancel = local.cancelAtPeriodEnd && ms(local.currentPeriodEnd) !== null && nowMs < ms(local.currentPeriodEnd);
    const alreadyPastDue = remote.status === "halted" && local.status === "past_due";
    if (!expectedCancel && !alreadyPastDue) findings.push({ kind: "missed_end", eventType: END_EVENT[remote.status], remoteStatus: remote.status });
  }

  if (live && !remoteEnded && local.status === "incomplete" && (remote.status === "active" || captured.length > 0)) {
    const payment = captured[0] ?? null;
    if (payment) covered.add(payment.providerPaymentId);
    findings.push({ kind: "missed_activation", payment, remote });
  }

  if (live && !remoteEnded && ["active", "past_due"].includes(local.status)) {
    const localCaptured = localPayments.filter((p) => p.status === "captured" && p.kind !== "upgrade_proration").length;
    const remoteEnd = ms(remote.currentEnd);
    const localEnd = ms(local.currentPeriodEnd);
    const laterPeriod = remoteEnd !== null && localEnd !== null && remoteEnd > localEnd;
    const moreCharges = Number.isInteger(remote.paidCount) && remote.paidCount > 1 && remote.paidCount > localCaptured;
    if (laterPeriod || moreCharges) {
      const payment = captured.length ? captured[captured.length - 1] : null;
      if (payment) covered.add(payment.providerPaymentId);
      findings.push({ kind: "missed_charge", payment, remote });
    }
  }

  for (const rp of captured) {
    if (covered.has(rp.providerPaymentId)) continue;
    const lp = localById.get(rp.providerPaymentId);
    if (!lp || RANK[lp.status] < RANK.captured) findings.push({ kind: "missed_payment", payment: rp, remote });
  }

  for (const rp of remotePayments.filter((p) => p.status === "failed")) {
    if (localById.has(rp.providerPaymentId)) continue;
    // Only a gateway that is still retrying (pending) on a subscription we think is fine should flip it to past_due.
    const affectsState = live && remote.status === "pending" && local.status === "active";
    findings.push({ kind: "missed_failure", payment: rp, remote, affectsState });
  }

  // Local wins: the user paid for OUR plan. A queued change at the gateway means a fix is already in place.
  if (live && !remoteEnded && ["active", "past_due"].includes(local.status) && remote.providerPlanId && !remote.hasScheduledChanges) {
    const remotePlan = plansByProviderId[remote.providerPlanId] ?? null;
    if (remotePlan && remotePlan !== local.planCode && remotePlan !== local.pendingPlanCode) {
      findings.push({ kind: "plan_mismatch", remotePlan, localPlan: local.planCode });
    }
  }
  return findings;
};

const FLAG_ONLY = new Set(["amount_mismatch", "provider_unknown"]);
const MAX_CONSECUTIVE_ERRORS = 5;

export const createReconciliation = ({
  plans,
  subscriptions,
  payments,
  provider,
  applyEvent,
  now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  gapMs = 200,
  skipRecentMs = 2 * 60 * 1000,
  log = console,
}) => {
  let running = false;

  const toEvent = (finding, sub) => {
    const base = { createdAt: now(), providerSubscriptionId: sub.providerSubscriptionId, notes: { appSubscriptionId: String(sub._id) }, refund: null };
    const sid = sub.providerSubscriptionId;
    const subPart = (r) => ({ status: r.status, currentStart: r.currentStart, currentEnd: r.currentEnd, providerPlanId: r.providerPlanId, paidCount: r.paidCount });
    const id = (type, p) => `reconcile:${p?.providerPaymentId ?? sid}:${type}`;
    switch (finding.kind) {
      case "missed_activation":
        return { ...base, eventId: id("subscription.activated", finding.payment), type: "subscription.activated", payment: finding.payment, subscription: subPart(finding.remote) };
      case "missed_charge":
        return { ...base, eventId: id("subscription.charged", finding.payment), type: "subscription.charged", payment: finding.payment, subscription: subPart(finding.remote) };
      case "missed_payment":
        return { ...base, eventId: id("payment.captured", finding.payment), type: "payment.captured", payment: finding.payment, subscription: null };
      case "missed_failure":
        return finding.affectsState
          ? { ...base, eventId: id("payment.failed", finding.payment), type: "payment.failed", payment: finding.payment, subscription: null }
          : { ...base, eventId: id("record", finding.payment), type: "internal.record_payment", payment: finding.payment, subscription: null };
      case "missed_end":
        return { ...base, eventId: `reconcile:${sid}:${finding.eventType}`, type: finding.eventType, payment: null, subscription: subPart(finding.remote ?? {}) };
      default:
        return null;
    }
  };

  const examine = async (sub, report, plansByProviderId) => {
    const [remote, remotePayments, localPayments] = await Promise.all([
      provider.fetchSubscription(sub.providerSubscriptionId),
      provider.listSubscriptionPayments(sub.providerSubscriptionId),
      payments.listBySubscription(sub._id),
    ]);
    const findings = diffSubscription({ local: sub, localPayments, remote, remotePayments, plansByProviderId, now: now() });
    for (const finding of findings) {
      const entry = { subscriptionId: String(sub._id), kind: finding.kind };
      if (FLAG_ONLY.has(finding.kind)) {
        report.flagged.push(entry);
        continue;
      }
      if (finding.kind === "plan_mismatch") {
        const plan = await plans.findByCode(sub.planCode);
        await provider.changePlan(sub.providerSubscriptionId, { providerPlanId: plan?.razorpayPlanId, atCycleEnd: true });
        log.warn(`[reconcile] plan_mismatch subscription=${sub._id} local=${finding.localPlan} remote=${finding.remotePlan}: asked the gateway to follow local`);
        report.fixed.push(entry);
        continue;
      }
      const event = toEvent({ ...finding, remote: finding.remote ?? remote }, sub);
      try {
        await applyEvent({ event, source: "reconcile" });
        report.fixed.push(entry);
      } catch (error) {
        report.errors += 1;
        log.error(`[reconcile] could not apply ${finding.kind} for subscription ${sub._id}: ${error?.message}`);
      }
    }
  };

  const runOnce = async ({ limit = 200 } = {}) => {
    if (running) return "already_running";
    running = true;
    const started = now().getTime();
    const report = { checked: 0, fixed: [], flagged: [], errors: 0, aborted: false, durationMs: 0 };
    try {
      const planList = await plans.listAll?.();
      const plansByProviderId = Object.fromEntries((planList ?? []).filter((p) => p.razorpayPlanId).map((p) => [p.razorpayPlanId, p.code]));
      const candidates = await subscriptions.listReconcilable({ now: now(), limit });
      let streak = 0;
      for (const sub of candidates) {
        const updated = sub.updatedAt ? new Date(sub.updatedAt).getTime() : 0;
        if (now().getTime() - updated < skipRecentMs) continue; // a live webhook is probably handling it
        if (!sub.providerSubscriptionId) {
          await subscriptions.touchReconciled(sub._id, now()); // never reached the gateway: nothing to compare
          continue;
        }
        await sleep(gapMs);
        try {
          await examine(sub, report, plansByProviderId);
          streak = 0;
        } catch (error) {
          streak += 1;
          report.errors += 1;
          log.error(`[reconcile] provider error for subscription ${sub._id}: ${error?.message}`);
          if (streak >= MAX_CONSECUTIVE_ERRORS) {
            report.aborted = true;
            break;
          }
          continue; // not marked as reconciled: it is retried first next time
        }
        report.checked += 1;
        await subscriptions.touchReconciled(sub._id, now());
      }
    } finally {
      running = false;
      report.durationMs = now().getTime() - started;
    }
    log.log?.(JSON.stringify({ event: "billing_reconcile", ...report }));
    return report;
  };

  return { runOnce };
};
