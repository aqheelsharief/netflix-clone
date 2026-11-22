import { env } from "../../config/env.js";
import { detailsTable, escapeHtml, formatIst, heading, layout, paragraph, textFooter } from "./layout.js";

// data: { name, at }
// Confirmation that the "This wasn't me" link was used and the account was locked down.
export const render = ({ name, at }) => {
  const firstName = String(name || "there").trim().split(/\s+/)[0];
  const subject = "Your Netflix Clone account has been secured";

  const html = layout({
    preheader: "All devices were signed out.",
    body: [
      heading("Your account is secured"),
      paragraph(
        `Hi ${escapeHtml(firstName)}, you used the "This wasn't me" link, so we signed out <strong>every device</strong> and paused sign-in until you set a new password. A separate email with the reset link is on its way.`,
      ),
      detailsTable([["Time", formatIst(at)]]),
      paragraph(`Questions? Sign in after resetting your password and review <strong>Account &rarr; Devices</strong> at ${escapeHtml(env.CLIENT_URL)}.`),
    ].join(""),
    footerNote: "This is a security notification.",
  });

  const text = [
    "Your account is secured",
    "",
    `Hi ${firstName}, you used the "This wasn't me" link (${formatIst(at)}).`,
    "Every device was signed out and sign-in is paused until you set a new password.",
    "A separate email with the reset link is on its way.",
    textFooter(),
  ].join("\n");

  return { subject, html, text };
};
