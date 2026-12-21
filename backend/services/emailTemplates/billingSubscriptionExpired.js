import { billingMail, formatDate, need } from "./billingShared.js";

// data: { name, planName, endedAt, resubscribeUrl }
export const render = (data) => {
  need("billing_subscription_expired", data, ["planName", "endedAt", "resubscribeUrl"]);
  return billingMail({
    subject: "Your subscription has ended",
    preheader: `Your ${data.planName} plan ended on ${formatDate(data.endedAt)}.`,
    title: "Your subscription has ended",
    name: data.name,
    paragraphs: [`We could not collect payment, so your ${data.planName} plan ended on ${formatDate(data.endedAt)}. Playback is paused. Your account and profiles are safe.`, "Subscribe again to pick up where you left off."],
    rows: [["Plan", data.planName], ["Ended", formatDate(data.endedAt)]],
    cta: { label: "See plans", url: data.resubscribeUrl },
  });
};
