import { billingMail, formatDate, formatINR, need } from "./billingShared.js";

// data: { name, planName, amountPaise, renewsAt, manageUrl }
export const render = (data) => {
  need("billing_renewal_reminder", data, ["planName", "amountPaise", "renewsAt", "manageUrl"]);
  return billingMail({
    subject: `Your plan renews on ${formatDate(data.renewsAt)}`,
    preheader: `${formatINR(data.amountPaise)} will be charged on ${formatDate(data.renewsAt)}.`,
    title: "Your plan renews soon",
    name: data.name,
    paragraphs: [`Your ${data.planName} plan renews on ${formatDate(data.renewsAt)}. No action is needed. You can change or cancel before then.`],
    rows: [["Plan", data.planName], ["Renews on", formatDate(data.renewsAt)], ["Amount", formatINR(data.amountPaise)]],
    cta: { label: "Manage billing", url: data.manageUrl },
  });
};
