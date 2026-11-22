import { env } from "../../config/env.js";
import { button, detailsTable, escapeHtml, formatIst, heading, layout, paragraph, textFooter } from "./layout.js";

// data: { name, at }
export const render = ({ name, at }) => {
  const firstName = String(name || "there").trim().split(/\s+/)[0];
  const devicesUrl = `${env.CLIENT_URL}/account/devices`;
  const subject = "Your Netflix Clone password was changed";

  const html = layout({
    preheader: "Your password was just changed.",
    body: [
      heading("Your password was changed"),
      paragraph(`Hi ${escapeHtml(firstName)}, the password for your account was just changed. Other devices were signed out.`),
      detailsTable([["Time", formatIst(at)]]),
      paragraph(
        "If you made this change, you can ignore this email. If you did <strong>not</strong>, someone else may have access: check your devices and reset your password immediately.",
      ),
      button("Review devices", devicesUrl),
    ].join(""),
    footerNote: "This is a security notification.",
  });

  const text = [
    "Your password was changed",
    "",
    `Hi ${firstName}, the password for your account was just changed (${formatIst(at)}). Other devices were signed out.`,
    "",
    "If you did not make this change, review your devices and reset your password now:",
    devicesUrl,
    textFooter(),
  ].join("\n");

  return { subject, html, text };
};
