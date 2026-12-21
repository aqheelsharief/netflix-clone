/*
| Builds the { template, dedupeKey, data } for each billing email. The ONLY place the data shapes in doc 4, 2.1 are
| assembled, so applyEvent, billingService and the reminder job cannot drift apart.
| Pure: no I/O, no clock (the caller passes `at`), no model imports. The recipient address is NOT here: the caller
| reads it from the user record at queue time, never from an event.
*/
import { BILLING_TEMPLATES as T, billingEmailKeys as K } from "./billingEmailKeys.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const ms = (d) => (d ? new Date(d).getTime() : 0);

// Fixed paths (doc 5 uses exactly these routes).
export const billingLinks = (clientUrl) => {
  const base = String(clientUrl ?? "").replace(/\/+$/, "");
  return {
    pricingUrl: `${base}/pricing`,
    manageUrl: `${base}/account/billing`,
    receiptUrl: (paymentId) => `${base}/account/billing/receipt/${paymentId}`,
  };
};

export const buildBillingEmail = (kind, c) => {
  const { user, sub, plan, oldPlan, payment, at, graceDays = 0 } = c;
  const links = billingLinks(c.clientUrl);
  const name = user?.name ?? null;
  const planName = plan?.name ?? sub?.planCode;
  const paymentKey = payment?.providerPaymentId ?? c.fallbackPaymentKey;
  const paymentId = payment?._id ?? payment?.id;

  switch (kind) {
    case "subscription_started":
      return {
        template: T.subscriptionStarted,
        dedupeKey: K.subscriptionStarted(sub._id),
        data: {
          name, planName,
          amountPaise: payment?.amountPaise ?? sub.priceSnapshotPaise,
          receiptNumber: payment?.receiptNumber ?? null,
          paidAt: payment?.capturedAt ?? at,
          periodStart: sub.currentPeriodStart, periodEnd: sub.currentPeriodEnd,
          maxStreams: plan?.maxStreams, maxQuality: plan?.maxQuality,
          receiptUrl: paymentId ? links.receiptUrl(paymentId) : links.manageUrl,
        },
      };
    case "payment_success":
      return {
        template: T.paymentSuccess,
        dedupeKey: K.paymentSuccess(paymentKey),
        data: {
          name, planName,
          amountPaise: payment?.amountPaise ?? sub.priceSnapshotPaise,
          receiptNumber: payment?.receiptNumber ?? null,
          paidAt: payment?.capturedAt ?? at,
          periodStart: sub.currentPeriodStart, periodEnd: sub.currentPeriodEnd,
          method: payment?.method ?? "online payment",
          receiptUrl: paymentId ? links.receiptUrl(paymentId) : links.manageUrl,
        },
      };
    case "payment_failed":
      return {
        template: T.paymentFailed,
        dedupeKey: K.paymentFailed(paymentKey),
        data: {
          name, planName,
          amountPaise: payment?.amountPaise ?? sub.priceSnapshotPaise,
          graceEndsAt: new Date(ms(sub.currentPeriodEnd || at) + graceDays * DAY_MS),
          manageUrl: links.manageUrl,
        },
      };
    case "plan_changed": // an upgrade whose payment was captured
      return {
        template: T.planChanged,
        dedupeKey: K.planChangedUpgrade(paymentKey),
        data: {
          name, kind: "upgrade", oldPlanName: oldPlan?.name ?? c.oldPlanCode, newPlanName: planName,
          effectiveAt: at, amountPaise: payment?.amountPaise ?? 0, receiptNumber: payment?.receiptNumber ?? null,
          manageUrl: links.manageUrl,
        },
      };
    case "plan_change_scheduled": // a downgrade at the end of the period
      return {
        template: T.planChanged,
        dedupeKey: K.planChangeScheduled(sub._id, c.toPlan.code, ms(sub.currentPeriodEnd)),
        data: {
          name, kind: "downgrade_scheduled", oldPlanName: planName, newPlanName: c.toPlan.name,
          effectiveAt: sub.currentPeriodEnd, manageUrl: links.manageUrl,
        },
      };
    case "subscription_canceled":
      return {
        template: T.subscriptionCanceled,
        dedupeKey: K.subscriptionCanceled(sub._id, ms(c.canceledAt ?? sub.canceledAt ?? at)),
        data: { name, planName, accessUntil: sub.currentPeriodEnd, resubscribeUrl: links.pricingUrl },
      };
    case "subscription_expired":
      return {
        template: T.subscriptionExpired,
        dedupeKey: K.subscriptionExpired(sub._id),
        data: { name, planName, endedAt: sub.endedAt ?? at, resubscribeUrl: links.pricingUrl },
      };
    case "renewal_reminder":
      return {
        template: T.renewalReminder,
        dedupeKey: K.renewalReminder(sub._id, ms(sub.currentPeriodEnd)),
        data: { name, planName, amountPaise: sub.priceSnapshotPaise, renewsAt: sub.currentPeriodEnd, manageUrl: links.manageUrl },
      };
    default:
      throw new Error(`Unknown billing email kind: ${kind}`);
  }
};
