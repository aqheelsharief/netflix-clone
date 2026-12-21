import { billingMail, formatDate, formatINR, need } from "./billingShared.js";

// data: { name, planName, amountPaise, receiptNumber, paidAt, periodStart, periodEnd, method, receiptUrl }
export const render = (data) => {
  need("billing_payment_success", data, ["planName", "amountPaise", "receiptNumber", "paidAt", "periodStart", "periodEnd", "method", "receiptUrl"]);
  return billingMail({
    subject: `Payment received for ${data.planName}`,
    preheader: `We received ${formatINR(data.amountPaise)} for your ${data.planName} plan.`,
    title: "Payment received",
    name: data.name,
    paragraphs: ["Your plan has renewed. Thank you."],
    rows: [
      ["Plan", data.planName],
      ["Amount", formatINR(data.amountPaise)],
      ["Paid on", formatDate(data.paidAt)],
      ["Paid with", data.method],
      ["Covers", `${formatDate(data.periodStart)} to ${formatDate(data.periodEnd)}`],
      ["Receipt", data.receiptNumber],
    ],
    cta: { label: "View receipt", url: data.receiptUrl },
  });
};
