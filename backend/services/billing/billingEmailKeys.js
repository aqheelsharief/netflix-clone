/*
| Template names and dedupe keys for the seven billing emails. ONE file so the services that queue the mails and the
| tests that check them share the exact strings (a key built differently in two places = a duplicate email).
| The outbox has a unique index on dedupeKey, so the same key can never be queued twice.
*/
export const BILLING_TEMPLATES = Object.freeze({
  subscriptionStarted: "billing_subscription_started",
  paymentSuccess: "billing_payment_success",
  paymentFailed: "billing_payment_failed",
  planChanged: "billing_plan_changed",
  subscriptionCanceled: "billing_subscription_canceled",
  subscriptionExpired: "billing_subscription_expired",
  renewalReminder: "billing_renewal_reminder",
});

export const billingEmailKeys = Object.freeze({
  subscriptionStarted: (subscriptionId) => `billing:subscription_started:${subscriptionId}`,
  paymentSuccess: (providerPaymentId) => `billing:payment_success:${providerPaymentId}`,
  paymentFailed: (providerPaymentId) => `billing:payment_failed:${providerPaymentId}`,
  planChangedUpgrade: (providerPaymentId) => `billing:plan_changed:${providerPaymentId}`,
  planChangeScheduled: (subscriptionId, toPlanCode, periodEndEpoch) =>
    `billing:plan_change_scheduled:${subscriptionId}:${toPlanCode}:${periodEndEpoch}`,
  subscriptionCanceled: (subscriptionId, canceledAtEpoch) => `billing:subscription_canceled:${subscriptionId}:${canceledAtEpoch}`,
  subscriptionExpired: (subscriptionId) => `billing:subscription_expired:${subscriptionId}`,
  renewalReminder: (subscriptionId, periodEndEpoch) => `billing:renewal_reminder:${subscriptionId}:${periodEndEpoch}`,
});
