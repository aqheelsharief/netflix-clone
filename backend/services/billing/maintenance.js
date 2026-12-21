/*
| Maintenance: time-based changes. Loads candidates, asks the pure sweepActions what to do, and applies each
| action through applyEvent as an internal event (source "sweep"), so sweeps get the same version check and
| idempotency as webhooks. Event id: sweep:<subscriptionId>:<action>:<periodEndEpoch>.
|
| Correctness never depends on this running on time: access is derived from the stored period end plus grace
| (computeEntitlement). Sweeps only tidy the stored status. Safe to run twice, concurrently, or after an outage.
*/
import { sweepActions } from "./pure.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const epoch = (d) => (d ? new Date(d).getTime() : 0);

export const createMaintenance = ({
  subscriptions,
  applyEvent,
  provider,
  webhookService,
  now,
  graceDays = 0,
  simulatedAutoRenew = false,
  log = console,
}) => {
  // Demo helper: with the SIMULATED gateway and the flag on, a period that ended is renewed instead of expiring.
  const autoRenewSimulated = async (candidates) => {
    if (!simulatedAutoRenew || provider.name !== "simulated" || typeof provider.simulateRenewal !== "function") return 0;
    const at = now().getTime();
    let renewed = 0;
    for (const sub of candidates) {
      if (!["active", "past_due"].includes(sub.status) || sub.cancelAtPeriodEnd || !sub.providerSubscriptionId) continue;
      if (epoch(sub.currentPeriodEnd) > at) continue;
      try {
        const webhook = await provider.simulateRenewal(sub.providerSubscriptionId);
        await webhookService.handle({ rawBody: webhook.rawBody, headers: webhook.headers });
        renewed += 1;
      } catch (error) {
        log.error(`[maintenance] simulated renewal failed for subscription ${sub._id}: ${error?.message}`);
      }
    }
    return renewed;
  };

  const runSweeps = async () => {
    const at = now();
    const summary = { renewed: 0, actions: 0, applied: 0, ignored: 0, errors: 0 };
    let candidates = await subscriptions.listSweepCandidates({ now: at });
    summary.renewed = await autoRenewSimulated(candidates);
    if (summary.renewed) candidates = await subscriptions.listSweepCandidates({ now: now() });

    const byId = new Map(candidates.map((s) => [String(s._id), s]));
    const actions = sweepActions({ subscriptions: candidates, now: now(), graceDays });
    summary.actions = actions.length;
    for (const { subscriptionId, action } of actions) {
      const sub = byId.get(String(subscriptionId));
      const event = {
        eventId: `sweep:${subscriptionId}:${action}:${epoch(sub.currentPeriodEnd)}`,
        type: `internal.${action}`,
        createdAt: now(),
        providerSubscriptionId: sub.providerSubscriptionId ?? null,
        notes: { appSubscriptionId: String(subscriptionId) },
        payment: null,
        subscription: null,
        refund: null,
      };
      try {
        const result = await applyEvent({ event, source: "sweep" });
        if (result.ignored || result.note) summary.ignored += 1;
        else summary.applied += 1;
        // The gateway side of a never-paid start is closed on a best-effort basis.
        if (action === "expire_incomplete" && sub.providerSubscriptionId && !result.note && !result.ignored) {
          try {
            await provider.cancelSubscription(sub.providerSubscriptionId, { atCycleEnd: false });
          } catch (error) {
            log.error(`[maintenance] gateway cancel failed for subscription ${subscriptionId} (continuing): ${error?.message}`);
          }
        }
      } catch (error) {
        summary.errors += 1;
        log.error(`[maintenance] ${action} failed for subscription ${subscriptionId}: ${error?.message}`);
      }
    }
    return summary;
  };

  // Only RETURNS the candidates. The job in doc 4 queues the email with dedupe key
  // billing:renewal_reminder:<subscriptionId>:<periodEndEpoch>.
  const findRenewalReminders = async ({ daysBefore = 3 } = {}) => {
    const from = now();
    const to = new Date(from.getTime() + daysBefore * DAY_MS);
    const rows = await subscriptions.listRenewing({ from, to });
    return rows.map((s) => ({
      subscriptionId: String(s._id),
      userId: s.userId,
      planCode: s.planCode,
      pricePaise: s.priceSnapshotPaise,
      periodEnd: s.currentPeriodEnd,
      dedupeKey: `billing:renewal_reminder:${s._id}:${epoch(s.currentPeriodEnd)}`,
    }));
  };

  return { runSweeps, findRenewalReminders };
};
