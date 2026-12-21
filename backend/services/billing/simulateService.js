/*
| Dev-only helpers behind /api/billing/simulate/*. They play the GATEWAY for the signed-in user's own records.
|
| Rules (doc 3, 6.1):
|  - They only ever look up the CALLER's live subscription / open upgrade order, from userId. No id comes from the request.
|  - They build the same signed bytes the simulated provider would, then call webhookService.handle in-process,
|    so every state change goes through applyEvent and its checks. They never write subscription state directly.
|  - The one exception is advance(): it moves the period dates back (period fields only, version-checked), then runs
|    the maintenance sweep.
| The router is also only mounted when simulate is allowed (simulated mode, not production); this file does not
| check that again, because the router guards (devOnly + mounting) are the single place for it.
*/
import HttpError from "../../utils/HttpError.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const DELAYED_MS = 2000;

const noSub = () => new HttpError(404, "You have no subscription", "NO_ACTIVE_SUBSCRIPTION");

export const createSimulateService = ({
  provider,
  webhookService,
  subscriptions,
  payments,
  maintenance,
  getMine, // billing.getMySubscription({ userId })
  now = () => new Date(),
  schedule = (fn, ms) => setTimeout(fn, ms).unref?.(),
  log = console,
}) => {
  const requireLive = async (userId) => {
    const sub = await subscriptions.findLiveByUser(userId);
    if (!sub?.providerSubscriptionId) throw noSub();
    return sub;
  };

  const deliver = async (webhook, mode) => {
    if (mode === "never") return;
    const send = () => webhookService.handle({ rawBody: webhook.rawBody, headers: webhook.headers });
    if (mode === "delayed") {
      schedule(() => send().catch((e) => log.error(`[simulate] delayed webhook failed: ${e?.message}`)), DELAYED_MS);
      return;
    }
    await send();
  };

  const state = async (userId) => getMine({ userId });

  const pay = async ({ userId, target, outcome, webhook: mode }) => {
    let simulated;
    if (target === "subscription") {
      const sub = await requireLive(userId);
      if (sub.status !== "incomplete") throw new HttpError(404, "No pending checkout", "NOT_FOUND");
      simulated = await provider.simulateCheckout({ subscriptionId: sub.providerSubscriptionId, outcome });
    } else {
      const sub = await requireLive(userId);
      const open = (await payments.listBySubscription(sub._id))
        .filter((p) => p.kind === "upgrade_proration" && p.status === "created" && p.providerOrderId)
        .sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0))[0];
      if (!open) throw new HttpError(404, "No pending checkout", "NOT_FOUND");
      simulated = await provider.simulateCheckout({ orderId: open.providerOrderId, outcome });
    }
    await deliver(simulated.webhook, mode);
    if (outcome === "success") return { result: simulated.checkoutFields };
    return { failure: { code: "BAD_REQUEST_ERROR", description: "Payment failed (simulated)" } };
  };

  const renewal = async ({ userId, outcome }) => {
    const sub = await requireLive(userId);
    const webhook = outcome === "success"
      ? await provider.simulateRenewal(sub.providerSubscriptionId)
      : await provider.simulateRenewalFailure(sub.providerSubscriptionId);
    await deliver(webhook, "now");
    return state(userId);
  };

  const cancel = async ({ userId }) => {
    const sub = await requireLive(userId);
    await deliver(await provider.simulateCancel(sub.providerSubscriptionId), "now");
    return state(userId);
  };

  const halt = async ({ userId }) => {
    const sub = await requireLive(userId);
    await deliver(await provider.simulateHalt(sub.providerSubscriptionId), "now");
    return state(userId);
  };

  // Time travel: period dates move back by `days`, then the sweep notices. Period fields only, version-checked.
  const advance = async ({ userId, days }) => {
    const sub = await requireLive(userId);
    if (!sub.currentPeriodStart || !sub.currentPeriodEnd) throw new HttpError(409, "This subscription has no billing period yet", "INVALID_PLAN_CHANGE");
    const shift = (d) => new Date(new Date(d).getTime() - days * DAY_MS);
    const ok = await subscriptions.updateIfVersion(sub._id, sub.version, {
      currentPeriodStart: shift(sub.currentPeriodStart),
      currentPeriodEnd: shift(sub.currentPeriodEnd),
    });
    if (!ok) throw new HttpError(409, "The subscription changed while moving time. Try again.", "CONFLICT");
    await maintenance.runSweeps();
    return state(userId);
  };

  return { pay, renewal, cancel, halt, advance };
};
