import { billingMail, formatDate, formatINR, need } from "./billingShared.js";

// data: { name, kind: 'upgrade' | 'downgrade_scheduled', oldPlanName, newPlanName, effectiveAt, manageUrl,
//         amountPaise + receiptNumber (upgrades only) }
export const render = (data) => {
  need("billing_plan_changed", data, ["kind", "oldPlanName", "newPlanName", "effectiveAt", "manageUrl"]);
  if (!["upgrade", "downgrade_scheduled"].includes(data.kind)) throw new Error(`billing_plan_changed: unknown kind "${data.kind}"`);
  const upgrade = data.kind === "upgrade";
  if (upgrade) need("billing_plan_changed", data, ["amountPaise", "receiptNumber"]);

  const rows = [
    ["From", data.oldPlanName],
    ["To", data.newPlanName],
    [upgrade ? "Effective" : "Takes effect", formatDate(data.effectiveAt)],
    ...(upgrade ? [["Charged now", formatINR(data.amountPaise)], ["Receipt", data.receiptNumber]] : []),
  ];
  return billingMail({
    subject: `Your plan is changing to ${data.newPlanName}`,
    preheader: upgrade ? `You are now on ${data.newPlanName}.` : `Your plan changes to ${data.newPlanName} on ${formatDate(data.effectiveAt)}.`,
    title: upgrade ? `You are now on ${data.newPlanName}` : `Your plan will change to ${data.newPlanName}`,
    name: data.name,
    paragraphs: upgrade
      ? [`Your upgrade from ${data.oldPlanName} is active. The amount charged covers the rest of this billing period.`]
      : [`You will stay on ${data.oldPlanName} until ${formatDate(data.effectiveAt)}, then move to ${data.newPlanName}. You can undo this any time before then.`],
    rows,
    cta: { label: "Manage billing", url: data.manageUrl },
  });
};
