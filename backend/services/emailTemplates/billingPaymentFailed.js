import { billingMail, formatDate, formatINR, need } from "./billingShared.js";

// data: { name, planName, amountPaise, graceEndsAt, manageUrl }
// Never says WHY it failed (no gateway text, no card or UPI details).
export const render = (data) => {
  need("billing_payment_failed", data, ["planName", "amountPaise", "graceEndsAt", "manageUrl"]);
  return billingMail({
    subject: "We could not charge your payment method",
    preheader: `Your ${data.planName} renewal of ${formatINR(data.amountPaise)} was not paid.`,
    title: "We could not charge your payment method",
    name: data.name,
    paragraphs: [
      `The payment method on file was declined or could not be charged for your ${data.planName} renewal.`,
      `You can keep watching until ${formatDate(data.graceEndsAt)}. After that your access pauses unless the payment goes through.`,
    ],
    rows: [
      ["Plan", data.planName],
      ["Amount due", formatINR(data.amountPaise)],
      ["Access until", formatDate(data.graceEndsAt)],
    ],
    cta: { label: "Manage billing", url: data.manageUrl },
  });
};
