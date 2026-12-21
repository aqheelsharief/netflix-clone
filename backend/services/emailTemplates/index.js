import * as welcome from "./welcome.js";
import * as newLogin from "./newLogin.js";
import * as failedAttempts from "./failedAttempts.js";
import * as passwordChanged from "./passwordChanged.js";
import * as passwordReset from "./passwordReset.js";
import * as securityLinkUsed from "./securityLinkUsed.js";
import * as billing_subscription_started from "./billingSubscriptionStarted.js";
import * as billing_payment_success from "./billingPaymentSuccess.js";
import * as billing_payment_failed from "./billingPaymentFailed.js";
import * as billing_plan_changed from "./billingPlanChanged.js";
import * as billing_subscription_canceled from "./billingSubscriptionCanceled.js";
import * as billing_subscription_expired from "./billingSubscriptionExpired.js";
import * as billing_renewal_reminder from "./billingRenewalReminder.js";

// Adding a template (Task 4 billing mails, say) = one new file + one line here.
const templates = {
  welcome, newLogin, failedAttempts, passwordChanged, passwordReset, securityLinkUsed,
  billing_subscription_started, billing_payment_success, billing_payment_failed, billing_plan_changed,
  billing_subscription_canceled, billing_subscription_expired, billing_renewal_reminder,
};

export const templateNames = Object.keys(templates);

export const renderTemplate = (name, data = {}) => {
  const template = templates[name];
  if (!template) throw new Error(`Unknown email template: ${name}`);
  return template.render(data);
};
