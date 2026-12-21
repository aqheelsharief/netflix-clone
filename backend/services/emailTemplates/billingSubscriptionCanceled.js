import { billingMail, formatDate, need } from "./billingShared.js";

// data: { name, planName, accessUntil, resubscribeUrl }
export const render = (data) => {
  need("billing_subscription_canceled", data, ["planName", "accessUntil", "resubscribeUrl"]);
  return billingMail({
    subject: `Your subscription will end on ${formatDate(data.accessUntil)}`,
    preheader: `You can keep watching until ${formatDate(data.accessUntil)}.`,
    title: "Your subscription is canceled",
    name: data.name,
    paragraphs: [`Your ${data.planName} plan will not renew. You can keep watching until ${formatDate(data.accessUntil)}.`, "Changed your mind? You can subscribe again any time."],
    rows: [["Plan", data.planName], ["Access until", formatDate(data.accessUntil)]],
    cta: { label: "See plans", url: data.resubscribeUrl },
  });
};
