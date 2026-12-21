import { billingMail, formatDate, formatINR, need } from "./billingShared.js";

// data: { name, planName, amountPaise, receiptNumber, paidAt, periodStart, periodEnd, maxStreams, maxQuality, receiptUrl }
export const render = (data) => {
  need("billing_subscription_started", data, ["planName", "amountPaise", "receiptNumber", "paidAt", "periodStart", "periodEnd", "maxStreams", "maxQuality", "receiptUrl"]);
  return billingMail({
    subject: `Welcome to Netflix Clone ${data.planName}`,
    preheader: `Your ${data.planName} plan is active.`,
    title: `Welcome to ${data.planName}`,
    name: data.name,
    paragraphs: ["Your payment went through and your plan is active. You can start watching now."],
    rows: [
      ["Plan", data.planName],
      ["Amount", formatINR(data.amountPaise)],
      ["Paid on", formatDate(data.paidAt)],
      ["Current period", `${formatDate(data.periodStart)} to ${formatDate(data.periodEnd)}`],
      ["Screens at once", String(data.maxStreams)],
      ["Best quality", `${data.maxQuality}p`],
      ["Receipt", data.receiptNumber],
    ],
    cta: { label: "View receipt", url: data.receiptUrl },
  });
};
