/*
| applyEvent: THE ONLY place that changes Subscription state. The webhook, the verify endpoint and the
| reconciliation job all end up here (source = "webhook" | "verify" | "reconcile").
|
| It only reads and writes OUR database. It never calls the gateway, never sends mail directly (it queues it
| with a deterministic dedupeKey) and never reads the clock (now() is injected). Every step is safe to re-run,
| so a crash anywhere just means the retry redoes the work and lands in the same state.
|
| Stores are injected (see stores.js for the Mongo ones, tests/helpers/billingFakes.js for the fakes):
|   subscriptions: findById, findByProviderId, updateIfVersion(id, version, patch) -> boolean
|   payments:      findByProviderPaymentId, findByProviderOrderId, insert (dup -> code 11000), update,
|                  setReceiptIfNone(id, receiptNumber) -> boolean
|   counters: next(key) -> number     plans: findByCode, findByProviderPlanId     users: findById
|   leases (optional): deleteByUserId     queueEmail({ to, template, data, dedupeKey })
*/
import HttpError from "../../utils/HttpError.js";
import { env } from "../../config/env.js";
import { buildBillingEmail } from "./billingEmails.js";
import { applyEventToSubscription, formatReceiptNumber } from "./pure.js";

const isDuplicateKey = (error) => error?.code === 11000;
const NEW_EVENT_GRACE_MS = 2 * 60 * 1000;
const MAX_CAS_ATTEMPTS = 3;
const toMs = (d) => (d instanceof Date ? d.getTime() : typeof d === "number" ? d : null);

// created 0, authorized and failed 1, captured 2, refunded 3. A payment never moves to a lower rank.
export const PAYMENT_RANK = Object.freeze({ created: 0, authorized: 1, failed: 1, captured: 2, refunded: 3 });
const rank = (status) => PAYMENT_RANK[status] ?? -1;

export const createApplyEvent = ({
  subscriptions,
  payments,
  counters,
  plans,
  users,
  leases = null,
  queueEmail,
  now,
  graceDays = 0,
  clientUrl = env.CLIENT_URL,
  log = console,
}) => {
  // ---------- 1. find our subscription ----------
  const findSubscription = async (event) => {
    if (event.providerSubscriptionId) {
      const found = await subscriptions.findByProviderId(event.providerSubscriptionId);
      if (found) return found;
    }
    if (event.notes?.appSubscriptionId) {
      const found = await subscriptions.findById(event.notes.appSubscriptionId);
      if (found) return found;
    }
    // Stand-alone payment events (an upgrade order) may carry neither: go through the order's payment row.
    const orderId = event.payment?.providerOrderId;
    if (orderId) {
      const paymentRow = await payments.findByProviderOrderId(orderId);
      if (paymentRow) return subscriptions.findById(paymentRow.subscriptionId);
    }
    return null;
  };

  // ---------- 2. payment row ----------
  const paymentKind = (event, sub) =>
    event.notes?.kind === "upgrade" ? "upgrade_proration" : sub.status === "incomplete" ? "initial" : "renewal";

  const insertPayment = async (event, sub, mappedPlan) => {
    const p = event.payment;
    const upgrade = event.notes?.kind === "upgrade";
    return payments.insert({
      userId: sub.userId,
      subscriptionId: sub._id,
      kind: paymentKind(event, sub),
      planCode: upgrade ? (event.notes.toPlanCode ?? sub.planCode) : (mappedPlan?.code ?? sub.planCode),
      amountPaise: p.amountPaise ?? sub.priceSnapshotPaise,
      currency: "INR",
      status: p.status ?? "created",
      provider: sub.provider,
      providerPaymentId: p.providerPaymentId,
      providerOrderId: p.providerOrderId ?? undefined,
      providerInvoiceId: p.providerInvoiceId ?? undefined,
      method: p.method ?? null,
      failureCode: p.failureCode ?? null,
      failureReason: p.failureReason ?? null,
      capturedAt: p.capturedAt ?? null,
      periodStart: p.status === "captured" ? (event.subscription?.currentStart ?? null) : null,
      periodEnd: p.status === "captured" ? (event.subscription?.currentEnd ?? null) : null,
    });
  };

  const findPaymentRow = async (p) => {
    let row = await payments.findByProviderPaymentId(p.providerPaymentId);
    if (!row && p.providerOrderId) {
      // The upgrade Payment we created at checkout time has the order id but no payment id yet: claim it.
      const byOrder = await payments.findByProviderOrderId(p.providerOrderId);
      if (byOrder && !byOrder.providerPaymentId) {
        try {
          await payments.update(byOrder._id, { providerPaymentId: p.providerPaymentId });
          row = { ...byOrder, providerPaymentId: p.providerPaymentId };
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
          row = await payments.findByProviderPaymentId(p.providerPaymentId);
        }
      }
    }
    return row;
  };

  const upsertPayment = async (event, sub, mappedPlan) => {
    const p = event.payment;
    if (!p?.providerPaymentId) return null;

    let row = await findPaymentRow(p);
    if (!row) {
      try {
        return await insertPayment(event, sub, mappedPlan);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        row = await payments.findByProviderPaymentId(p.providerPaymentId); // lost a race: continue with the winner
        if (!row) throw error;
      }
    }

    const patch = {};
    if (p.status && rank(p.status) > rank(row.status)) {
      patch.status = p.status;
      if (p.status === "failed") {
        patch.failureCode = p.failureCode ?? null;
        patch.failureReason = p.failureReason ?? null;
      }
      if (p.status === "captured") {
        patch.capturedAt = p.capturedAt ?? row.capturedAt ?? null;
        if (row.kind !== "upgrade_proration" && event.subscription?.currentStart) {
          patch.periodStart = event.subscription.currentStart;
          patch.periodEnd = event.subscription.currentEnd ?? null;
        }
      }
    }
    if (!row.providerOrderId && p.providerOrderId) patch.providerOrderId = p.providerOrderId;
    if (!row.providerInvoiceId && p.providerInvoiceId) patch.providerInvoiceId = p.providerInvoiceId;
    if (!row.method && p.method) patch.method = p.method;
    if (Object.keys(patch).length === 0) return row;
    await payments.update(row._id, patch);
    return { ...row, ...patch };
  };

  // D23: a refund only updates the payment record.
  const applyRefund = async (event) => {
    const r = event.refund;
    const paymentId = r?.providerPaymentId ?? event.payment?.providerPaymentId;
    if (!r || !paymentId || !Number.isInteger(r.amountPaise)) return;
    const row = await payments.findByProviderPaymentId(paymentId);
    if (!row) return;
    const refundedPaise = Math.min(row.amountPaise, Math.max(row.refundedPaise ?? 0, r.amountPaise));
    const patch = {};
    if (refundedPaise !== (row.refundedPaise ?? 0)) patch.refundedPaise = refundedPaise;
    if (refundedPaise === row.amountPaise && rank("refunded") > rank(row.status)) patch.status = "refunded";
    if (Object.keys(patch).length) await payments.update(row._id, patch);
  };

  // ---------- 5. effects ----------
  const assignReceipt = async (payment, at) => {
    if (!payment || payment.receiptNumber || payment.status !== "captured") return payment;
    const year = at.getUTCFullYear();
    const seq = await counters.next(`receipt:${year}`);
    const receiptNumber = formatReceiptNumber(year, seq);
    // Conditional write: a retry or a racing worker can never give one payment a second number.
    const won = await payments.setReceiptIfNone(payment._id, receiptNumber);
    return won ? { ...payment, receiptNumber } : payment;
  };

  const queue = async (message) => {
    try {
      await queueEmail(message);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error; // a real outbox failure: let the event be retried
    }
  };

  const runEffects = async ({ effects, sub, patch, event, payment }) => {
    const at = now();
    const finalSub = { ...sub, ...patch };
    let paymentRow = payment;

    if (effects.includes("receipt:assign")) paymentRow = await assignReceipt(paymentRow, at);
    if (effects.includes("leases:revoke") && leases) await leases.deleteByUserId(sub.userId);

    const emailEffects = effects.filter((e) => e.startsWith("email:"));
    if (emailEffects.length === 0) return;
    const user = await users.findById(sub.userId);
    if (!user?.email) {
      log.warn(`[billing] no email address for user of subscription ${sub._id}; skipped ${emailEffects.join(",")}`);
      return;
    }
    const plan = await plans.findByCode(finalSub.planCode);
    // The plan before this event (only an upgrade email needs it).
    const oldPlan = sub.planCode !== finalSub.planCode ? await plans.findByCode(sub.planCode) : null;
    const ctx = {
      user, sub: finalSub, plan, oldPlan, oldPlanCode: sub.planCode, payment: paymentRow, at, graceDays,
      clientUrl, fallbackPaymentKey: event.eventId,
    };
    const kinds = {
      "email:subscription_started": "subscription_started",
      "email:payment_success": "payment_success",
      "email:payment_failed": "payment_failed",
      "email:plan_changed": "plan_changed",
      "email:subscription_canceled": "subscription_canceled",
      "email:subscription_expired": "subscription_expired",
    };
    const messages = Object.fromEntries(
      emailEffects.filter((e) => kinds[e]).map((e) => [e, buildBillingEmail(kinds[e], ctx)]),
    );
    for (const effect of emailEffects) {
      const message = messages[effect];
      if (message) await queue({ to: user.email, ...message });
    }
  };

  // ---------- the pipeline ----------
  const applyEvent = async ({ event, source = "webhook" }) => {
    if (!event || typeof event.type !== "string") throw new TypeError("applyEvent needs a normalized event");
    const at = now();

    let sub = await findSubscription(event);
    if (!sub) {
      const age = at.getTime() - (toMs(event.createdAt) ?? at.getTime());
      if (age < NEW_EVENT_GRACE_MS) {
        // Maybe the local row is still being written: fail so the retry sweep tries again.
        throw new HttpError(500, "Subscription not found yet", "INTERNAL");
      }
      return { ignored: "subscription_unknown" };
    }

    // Map the gateway's plan id to ours (also how a provider-side scheduled downgrade lands locally).
    let mappedPlan = null;
    if (event.subscription?.providerPlanId) {
      mappedPlan = await plans.findByProviderPlanId(event.subscription.providerPlanId);
    }
    const pureEvent = mappedPlan && event.subscription ? { ...event, subscription: { ...event.subscription, planCode: mappedPlan.code } } : event;

    const payment = await upsertPayment(event, sub, mappedPlan);
    if (event.refund) await applyRefund(event);

    let result = null;
    for (let attempt = 1; attempt <= MAX_CAS_ATTEMPTS; attempt += 1) {
      result = applyEventToSubscription({ subscription: sub, event: pureEvent, now: at, graceDays });
      const patch = { ...result.patch };
      if (Object.keys(patch).length === 0) break;
      if (result.effects.includes("price:snapshot") && patch.planCode) {
        const plan = await plans.findByCode(patch.planCode);
        if (plan) patch.priceSnapshotPaise = plan.pricePaise;
      }
      if (await subscriptions.updateIfVersion(sub._id, sub.version, patch)) {
        result = { ...result, patch };
        break;
      }
      // Someone else wrote first: reload and decide again.
      const fresh = await subscriptions.findById(sub._id);
      if (!fresh) throw new HttpError(500, "Subscription vanished", "INTERNAL");
      sub = fresh;
      result = null;
    }
    if (!result) {
      log.error(`[billing] event ${event.eventId} could not be applied after ${MAX_CAS_ATTEMPTS} attempts (write conflicts)`);
      throw new HttpError(500, "Concurrent update, retry", "INTERNAL");
    }

    if (result.effects.length) {
      await runEffects({ effects: result.effects, sub, patch: result.patch, event, payment });
    }
    return { processed: true, source, effects: result.effects, ...(result.ignored ? { note: result.ignored } : {}) };
  };

  return { applyEvent };
};
