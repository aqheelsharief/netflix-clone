import { env } from "../../config/env.js";
import {
  button,
  escapeHtml,
  detailsTable,
  formatIst,
  heading,
  layout,
  paragraph,
  textFooter,
} from "./layout.js";

// data: { name, attempts, lockMinutes, ipMasked, location, at }
export const render = ({ name, attempts, lockMinutes, ipMasked, location, at }) => {
  const firstName = String(name || "there").trim().split(/\s+/)[0];
  const securityUrl = `${env.CLIENT_URL}/account/security`;
  const subject = "Several failed sign-in attempts on your account";

  const html = layout({
    preheader: `We paused sign-ins from one network for ${lockMinutes} minutes.`,
    body: [
      heading("Failed sign-in attempts"),
      paragraph(
        `Hi ${escapeHtml(firstName)}, there were <strong>${Number(attempts) || "several"} failed sign-in attempts</strong> on your account. As a precaution we paused sign-ins from that network for <strong>${Number(lockMinutes) || 15} minutes</strong>.`,
      ),
      detailsTable([
        ["Approx. location", location || "Unknown"],
        ["IP address", ipMasked || "Unknown"],
        ["Last attempt", formatIst(at)],
      ]),
      paragraph("If this was you, wait a few minutes and try again. Nothing else is needed."),
      paragraph(
        "If it wasn't you, someone may be guessing your password. Change it now and consider signing out other devices:",
      ),
      button("Review security settings", securityUrl),
    ].join(""),
    footerNote: "Your account was not accessed. This is a precaution.",
  });

  const text = [
    "Failed sign-in attempts",
    "",
    `Hi ${firstName}, there were ${Number(attempts) || "several"} failed sign-in attempts on your account.`,
    `As a precaution we paused sign-ins from that network for ${Number(lockMinutes) || 15} minutes.`,
    `  Location: ${location || "Unknown"} (approximate)`,
    `  IP:       ${ipMasked || "Unknown"}`,
    `  Last try: ${formatIst(at)}`,
    "",
    "If this was you, wait a few minutes and try again.",
    "If it wasn't, change your password and review your devices:",
    securityUrl,
    textFooter(),
  ].join("\n");

  return { subject, html, text };
};
