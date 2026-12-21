/*
| billingService: what a logged-in USER can do about billing. Every method takes userId from the authenticated
| request (never the body) and answers 404 for rows that are not theirs, so ids cannot be probed.
|
| Money-moving STATE changes still go through applyEvent (verifyCheckout builds a synthetic event). The few
| direct writes here are the user's own intent (cancel, downgrade, undo) and use the same compare-and-set.
| Nothing a client sends activates anything: only a verified signature plus a payment fetched from the gateway.
|
| Responses use the serializers below: no provider ids, no versions, no failure details, no raw gateway data.
*/
import HttpError from "../../utils/HttpError.js";
import { addBillingPeriod, classifyChange, computeEntitlement, computeProrationBreakdown } from "./pure.js";
import { publicPlan, publicSubscription, publicPayment, buildCheckoutObject } from "./serializers.js";
import { buildBillingEmail } from "./billingEmails.js";
import { env } from "../../config/env.js";

export { publicPlan, publicSubscription, publicPayment };

const isDuplicateKey = (error) => error?.code === 11000;
const INCOMPLETE_REUSE_MS = 24 * 60 * 60 * 1000;
const MAX_PAGE_SIZE = 50;
const MAX_CAS_ATTEMPTS = 3;
const nonEmpty = (v) => typeof v === "string" && v.length > 0 && v.length <= 200;
const same = (a, b) => String(a) === String(b);

export const createBillingService = ({
  plans,
  subscriptions,
  payments,
  users,
  leases = null,
  provider,
  applyEvent,
  queueEmail,
  now,
  graceDays = 0,
  clientUrl = env.CLIENT_URL,
  log = console,
}) => {
  const notFound = (what = "Subscription") => new HttpError(404, `${what} not found`, "NO_ACTIVE_SUBSCRIPTION");
  const invalidChange = (message) => new HttpError(400, message, "INVALID_PLAN_CHANGE");

  const requirePlan = async (code) => {
    const plan = typeof code === "string" ? await plans.findByCode(code) : null;
    if (!plan || !plan.active) throw new HttpError(404, "Plan not found", "PLAN_NOT_FOUND");
    return plan;
  };

  const requireLive = async (userId) => {
    const live = await subscriptions.findLiveByUser(userId);
    if (!live) throw notFound();
    return live;
  };

  // Reload-and-retry compare-and-set. `build(fresh)` returns a patch, or null for "nothing to do".
  const casUpdate = async (id, build) => {
    for (let attempt = 1; attempt <= MAX_CAS_ATTEMPTS; attempt += 1) {
      const fresh = await subscriptions.findById(id);
      if (!fresh) throw notFound();
      const patch = build(fresh);
      if (!patch) return fresh;
      if (await subscriptions.updateIfVersion(fresh._id, fresh.version, patch)) return { ...fresh, ...patch, version: fresh.version + 1 };
    }
    throw new HttpError(409, "Please try again", "CONFLICT");
  };

  const wrapProvider = async (operation, fn) => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      log.error(`[billing] ${operation} failed: ${error?.message}`);
      throw new HttpError(502, "Payment provider error", "PAYMENT_PROVIDER_ERROR");
    }
  };

  // Best effort: the local state is what matters, reconciliation fixes a gateway that disagrees.
  const bestEffort = async (operation, fn) => {
    try {
      await fn();
    } catch (error) {
      log.error(`[billing] ${operation} failed (continuing): ${error?.message}`);
    }
  };

  const endedPatch = (at) => ({ status: "canceled", isLive: false, endedAt: at, canceledAt: at, cancelAtPeriodEnd: false });

  // Best effort and deduped by key: a failure to queue a mail never undoes the billing change that triggered it.
  const queueBillingEmail = async (kind, sub, extra = {}) => {
    const [user, plan] = await Promise.all([users.findById(sub.userId), plans.findByCode(sub.planCode)]);
    if (!user?.email) return;
    try {
      const message = buildBillingEmail(kind, { user, sub, plan, at: now(), graceDays, clientUrl, ...extra });
      await queueEmail({ to: user.email, ...message });
    } catch (error) {
      if (!isDuplicateKey(error)) log.error(`[billing] could not queue ${kind} email: ${error?.message}`);
    }
  };
  const sendCanceledEmail = (sub, canceledAt) => queueBillingEmail("subscription_canceled", sub, { canceledAt });

  // The checkout object the browser opens (doc 3, section 3.3): provider output + signed-in user's details.
  const checkoutFor = async ({ userId, raw, plan, amountPaise, what }) => {
    const user = await users.findById(userId);
    return buildCheckoutObject({ raw, user, plan, amountPaise, description: what });
  };

  // ---------------- subscribe ----------------
  const subscribe = async ({ userId, planCode }) => {
    const plan = await requirePlan(planCode);
    const at = now();

    const live = await subscriptions.findLiveByUser(userId);
    if (live) {
      if (live.status !== "incomplete") throw new HttpError(409, "You already have a subscription", "SUBSCRIPTION_ALREADY_ACTIVE");
      const fresh = at.getTime() - new Date(live.createdAt).getTime() < INCOMPLETE_REUSE_MS;
      if (live.planCode === plan.code && fresh && live.providerSubscriptionId) {
        return { subscription: publicSubscription(live), checkout: await checkoutFor({ userId, raw: provider.buildCheckout(live.providerSubscriptionId), plan, amountPaise: plan.pricePaise, what: `${plan.name} plan` }) };
      }
      // A stale or different-plan attempt: close it (gateway side best effort) and start over.
      if (live.providerSubscriptionId) {
        await bestEffort("cancel stale incomplete subscription", () => provider.cancelSubscription(live.providerSubscriptionId, { atCycleEnd: false }));
      }
      await casUpdate(live._id, (s) => (s.status === "incomplete" ? { status: "canceled", isLive: false, endedAt: at, canceledAt: at } : null));
    }

    // The local row exists BEFORE the gateway one, so a webhook can never arrive for a subscription we do not know.
    let local;
    try {
      local = await subscriptions.insert({
        userId,
        planCode: plan.code,
        priceSnapshotPaise: plan.pricePaise,
        status: "incomplete",
        isLive: true,
        provider: provider.name,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        pastDueSince: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        endedAt: null,
        pendingPlanCode: null,
        pendingChangeAt: null,
        lastEventAt: null,
        lastReconciledAt: null,
        createdAt: at,
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw new HttpError(409, "You already have a subscription", "SUBSCRIPTION_ALREADY_ACTIVE");
      throw error;
    }

    let created;
    try {
      created = await wrapProvider("createSubscription", () =>
        provider.createSubscription({ plan, providerPlanId: plan.razorpayPlanId, appSubscriptionId: String(local._id), userId: String(userId) }),
      );
    } catch (error) {
      await bestEffort("close subscription after provider failure", () => casUpdate(local._id, () => ({ status: "canceled", isLive: false, endedAt: at, canceledAt: at })));
      throw error;
    }

    const saved = await casUpdate(local._id, () => ({ providerSubscriptionId: created.providerSubscriptionId }));
    return { subscription: publicSubscription(saved), checkout: await checkoutFor({ userId, raw: created.checkout, plan, amountPaise: plan.pricePaise, what: `${plan.name} plan` }) };
  };

  // ---------------- verifyCheckout ----------------
  const verifyCheckout = async ({ userId, kind, fields = {} }) => {
    if (kind !== "subscription" && kind !== "order") throw new HttpError(400, "Invalid request", "VALIDATION_ERROR");
    const paymentId = fields.razorpay_payment_id;
    const signature = fields.razorpay_signature;
    const bad = () => new HttpError(400, "Payment could not be verified", "PAYMENT_SIGNATURE_INVALID");
    if (!nonEmpty(paymentId) || !nonEmpty(signature)) throw bad();

    let sub;
    let orderPayment = null;
    let signed;
    if (kind === "subscription") {
      if (!nonEmpty(fields.razorpay_subscription_id)) throw bad();
      sub = await subscriptions.findByProviderId(fields.razorpay_subscription_id);
      if (!sub || !same(sub.userId, userId)) throw notFound();
      signed = { kind, paymentId, subscriptionId: fields.razorpay_subscription_id, signature };
    } else {
      if (!nonEmpty(fields.razorpay_order_id)) throw bad();
      orderPayment = await payments.findByProviderOrderId(fields.razorpay_order_id);
      if (!orderPayment || !same(orderPayment.userId, userId)) throw notFound("Payment");
      sub = await subscriptions.findById(orderPayment.subscriptionId);
      if (!sub || !same(sub.userId, userId)) throw notFound();
      signed = { kind, paymentId, orderId: fields.razorpay_order_id, signature };
    }

    if (!provider.verifyCheckoutSignature(signed)) throw bad();

    // The gateway is asked, never trusted: a valid signature alone does not prove the amount.
    const payment = await wrapProvider("fetchPayment", () => provider.fetchPayment(paymentId));
    const expectedPaise = kind === "subscription" ? sub.priceSnapshotPaise : orderPayment.amountPaise;
    if (!payment || payment.currency !== "INR" || payment.amountPaise !== expectedPaise) {
      log.warn(`[billing] amount_mismatch subscription=${sub._id} payment=${paymentId} expected=${expectedPaise} got=${payment?.amountPaise ?? "none"}`);
      throw bad();
    }
    if (kind === "order" && payment.providerOrderId && payment.providerOrderId !== fields.razorpay_order_id) throw bad();

    if (payment.status !== "captured") {
      // authorized: the webhook or reconciliation finishes it, the frontend keeps polling. failed: nothing to apply.
      return { subscription: publicSubscription(sub), paymentStatus: payment.status ?? "unknown" };
    }

    const planBefore = sub.planCode;
    const event = {
      eventId: `verify:${paymentId}`,
      type: "payment.captured",
      createdAt: now(),
      providerSubscriptionId: sub.providerSubscriptionId ?? null,
      notes:
        kind === "order"
          ? { kind: "upgrade", appSubscriptionId: String(sub._id), toPlanCode: orderPayment.planCode }
          : { appSubscriptionId: String(sub._id) },
      payment,
      subscription: null,
      refund: null,
    };
    await applyEvent({ event, source: "verify" });

    const fresh = await subscriptions.findById(sub._id);
    if (kind === "order" && fresh && fresh.planCode !== planBefore && fresh.providerSubscriptionId) {
      // Make the NEXT renewal bill the new plan. If the gateway refuses, reconciliation repairs the mismatch.
      const target = await plans.findByCode(fresh.planCode);
      if (target?.razorpayPlanId) {
        await bestEffort("changePlan after upgrade", () => provider.changePlan(fresh.providerSubscriptionId, { providerPlanId: target.razorpayPlanId, atCycleEnd: true }));
      }
    }
    return { subscription: publicSubscription(fresh ?? sub), paymentStatus: "captured" };
  };

  // ---------------- cancel / undo ----------------
  const cancel = async ({ userId }) => {
    const live = await subscriptions.findLiveByUser(userId);
    if (!live) {
      const latest = await subscriptions.findLatestByUser(userId);
      if (latest?.status === "canceled") return { subscription: publicSubscription(latest) }; // second call: same state
      throw notFound();
    }
    const at = now();

    if (live.status === "incomplete") {
      if (live.providerSubscriptionId) await bestEffort("cancel incomplete", () => provider.cancelSubscription(live.providerSubscriptionId, { atCycleEnd: false }));
      const ended = await casUpdate(live._id, (s) => (s.status === "incomplete" ? endedPatch(at) : null));
      return { subscription: publicSubscription(ended) };
    }

    if (live.status === "past_due") {
      // Not paying and leaving: end now (no grace for people who chose to go).
      if (live.providerSubscriptionId) await bestEffort("cancel past_due", () => provider.cancelSubscription(live.providerSubscriptionId, { atCycleEnd: false }));
      const ended = await casUpdate(live._id, (s) => (s.status === "past_due" ? endedPatch(at) : null));
      if (leases) await leases.deleteByUserId(live.userId);
      await sendCanceledEmail(ended, at);
      return { subscription: publicSubscription(ended) };
    }

    if (live.cancelAtPeriodEnd) return { subscription: publicSubscription(live) };
    // Ask the gateway first: if it refuses we must not tell the user the subscription is cancelling.
    await wrapProvider("cancelSubscription", () => provider.cancelSubscription(live.providerSubscriptionId, { atCycleEnd: true }));
    const updated = await casUpdate(live._id, (s) => (s.status === "active" && !s.cancelAtPeriodEnd ? { cancelAtPeriodEnd: true, canceledAt: at } : null));
    await sendCanceledEmail(updated, updated.canceledAt ?? at);
    return { subscription: publicSubscription(updated) };
  };

  const undoCancel = async ({ userId }) => {
    const live = await requireLive(userId);
    const at = now();
    const end = live.currentPeriodEnd ? new Date(live.currentPeriodEnd).getTime() : null;
    if (live.status !== "active" || !live.cancelAtPeriodEnd || end === null || at.getTime() >= end) {
      throw invalidChange("There is no scheduled cancellation to undo");
    }
    if (!provider.capabilities?.revokeScheduledCancel) {
      throw invalidChange("This cancellation cannot be undone. You can subscribe again after your current period ends.");
    }
    await wrapProvider("resumeSubscription", () => provider.resumeSubscription(live.providerSubscriptionId));
    const updated = await casUpdate(live._id, (s) => (s.cancelAtPeriodEnd ? { cancelAtPeriodEnd: false, canceledAt: null } : null));
    return { subscription: publicSubscription(updated) };
  };

  // ---------------- plan changes ----------------
  const requireActiveNotCancelling = (sub, what) => {
    if (sub.status !== "active") throw invalidChange(`${what} is only possible while your subscription is active and paid up`);
    if (sub.cancelAtPeriodEnd) throw invalidChange("Undo the cancellation first");
  };

  // Shared by quoteUpgrade and upgrade: same rules, same numbers, no side effects.
  const prepareUpgrade = async ({ userId, toPlanCode }) => {
    const sub = await requireLive(userId);
    requireActiveNotCancelling(sub, "Upgrading");
    const toPlan = await requirePlan(toPlanCode);
    const fromPlan = await plans.findByCode(sub.planCode);
    if (classifyChange(fromPlan, toPlan) !== "upgrade") throw invalidChange("That is not an upgrade");
    const at = now();
    const breakdown = computeProrationBreakdown({
      currentPricePaise: sub.priceSnapshotPaise,
      newPricePaise: toPlan.pricePaise,
      periodStart: sub.currentPeriodStart,
      periodEnd: sub.currentPeriodEnd,
      now: at,
    });
    if (breakdown.chargePaise <= 0) throw invalidChange("Your billing period is about to renew. Please try again after it does.");
    return { sub, fromPlan, toPlan, breakdown };
  };

  // A preview only: no provider call, no write. The order created by upgrade() recomputes the real amount.
  const quoteUpgrade = async ({ userId, toPlanCode }) => {
    const { sub, toPlan, breakdown } = await prepareUpgrade({ userId, toPlanCode });
    return {
      fromPlanCode: sub.planCode,
      toPlanCode: toPlan.code,
      amountPaise: breakdown.amountPaise,
      creditPaise: breakdown.creditPaise,
      chargePaise: breakdown.chargePaise,
      currency: "INR",
      periodEnd: sub.currentPeriodEnd,
      remainingDays: breakdown.remainingDays,
    };
  };

  const upgrade = async ({ userId, toPlanCode }) => {
    const { sub, toPlan, breakdown } = await prepareUpgrade({ userId, toPlanCode });
    const amountPaise = breakdown.chargePaise;

    const order = await wrapProvider("createOrder", () =>
      provider.createOrder({
        amountPaise,
        receipt: `up${String(sub._id).slice(-12)}${now().getTime().toString(36)}`,
        notes: { kind: "upgrade", appSubscriptionId: String(sub._id), toPlanCode: toPlan.code },
      }),
    );
    // Only the newest checkout stays open.
    await payments.supersedeOpenUpgrades(sub._id);
    const row = await payments.insert({
      userId: sub.userId,
      subscriptionId: sub._id,
      kind: "upgrade_proration",
      planCode: toPlan.code,
      amountPaise,
      currency: "INR",
      status: "created",
      provider: sub.provider,
      providerOrderId: order.providerOrderId,
    });
    const checkout = await checkoutFor({ userId, raw: order.checkout, plan: toPlan, amountPaise, what: `Upgrade to ${toPlan.name}` });
    return { checkout, paymentId: String(row._id), amountPaise, toPlanCode: toPlan.code };
  };

  const downgrade = async ({ userId, toPlanCode }) => {
    const sub = await requireLive(userId);
    requireActiveNotCancelling(sub, "Downgrading");
    const toPlan = await requirePlan(toPlanCode);
    const fromPlan = await plans.findByCode(sub.planCode);
    if (classifyChange(fromPlan, toPlan) !== "downgrade") throw invalidChange("That is not a downgrade");
    if (sub.pendingPlanCode === toPlan.code) return { subscription: publicSubscription(sub) };

    await wrapProvider("changePlan", () => provider.changePlan(sub.providerSubscriptionId, { providerPlanId: toPlan.razorpayPlanId, atCycleEnd: true }));
    const updated = await casUpdate(sub._id, (s) =>
      s.status === "active" && !s.cancelAtPeriodEnd ? { pendingPlanCode: toPlan.code, pendingChangeAt: s.currentPeriodEnd } : null,
    );
    // "Your plan will change on <date>": one mail per (subscription, target plan, period end).
    await queueBillingEmail("plan_change_scheduled", updated, { toPlan });
    return { subscription: publicSubscription(updated) };
  };

  const cancelScheduledDowngrade = async ({ userId }) => {
    const sub = await requireLive(userId);
    if (!sub.pendingPlanCode) throw invalidChange("There is no scheduled plan change");
    const current = await plans.findByCode(sub.planCode);
    await wrapProvider("changePlan", () => provider.changePlan(sub.providerSubscriptionId, { providerPlanId: current?.razorpayPlanId, atCycleEnd: true }));
    const updated = await casUpdate(sub._id, (s) => (s.pendingPlanCode ? { pendingPlanCode: null, pendingChangeAt: null } : null));
    return { subscription: publicSubscription(updated) };
  };

  // ---------------- reads ----------------
  const getMySubscription = async ({ userId }) => {
    const sub = (await subscriptions.findLiveByUser(userId)) ?? (await subscriptions.findLatestByUser(userId));
    if (!sub) return { subscription: null, plan: null, pendingPlan: null, entitlement: { allowed: false, reason: "SUBSCRIPTION_REQUIRED" } };
    const [plan, pendingPlan] = await Promise.all([plans.findByCode(sub.planCode), sub.pendingPlanCode ? plans.findByCode(sub.pendingPlanCode) : null]);
    if (!plan) log.error(`[billing] plan ${sub.planCode} missing for subscription ${sub._id}`);
    const entitlement = computeEntitlement({ subscription: sub, plan, now: now(), graceDays });
    return { subscription: publicSubscription(sub), plan: publicPlan(plan), pendingPlan: publicPlan(pendingPlan), entitlement };
  };

  const listMyPayments = async ({ userId, page = 1, limit = 20 }) => {
    const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
    const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), MAX_PAGE_SIZE) : 20;
    const { items, total } = await payments.listByUser({ userId, skip: (safePage - 1) * safeLimit, limit: safeLimit });
    return { items: items.map(publicPayment), page: safePage, limit: safeLimit, total };
  };

  const getReceipt = async ({ userId, paymentId }) => {
    const payment = nonEmpty(String(paymentId ?? "")) ? await payments.findById(paymentId) : null;
    if (!payment || !same(payment.userId, userId) || payment.status !== "captured") throw notFound("Receipt");
    const [sub, plan, user] = await Promise.all([subscriptions.findById(payment.subscriptionId), plans.findByCode(payment.planCode), users.findById(userId)]);
    const start = payment.periodStart ?? sub?.currentPeriodStart ?? payment.capturedAt ?? null;
    const end = payment.periodEnd ?? sub?.currentPeriodEnd ?? (start ? addBillingPeriod(start) : null);
    return {
      payment: publicPayment(payment),
      planName: plan?.name ?? payment.planCode,
      period: { start, end },
      receiptNumber: payment.receiptNumber ?? null,
      customer: { name: user?.name ?? null, email: user?.email ?? null },
    };
  };

  return { subscribe, verifyCheckout, cancel, undoCancel, quoteUpgrade, upgrade, downgrade, cancelScheduledDowngrade, getMySubscription, listMyPayments, getReceipt };
};
