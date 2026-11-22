import { env } from "../../config/env.js";
import {
  button,
  detailsTable,
  escapeHtml,
  formatIst,
  heading,
  layout,
  paragraph,
  textFooter,
} from "./layout.js";

// data: { name, deviceLabel, location, ipMasked, at, reasons: string[], revokeUrl }
export const render = ({ name, deviceLabel, location, ipMasked, at, reasons = [], revokeUrl }) => {
  const firstName = String(name || "there").trim().split(/\s+/)[0];
  const manageUrl = `${env.CLIENT_URL}/account/devices`;
  const when = formatIst(at);
  const subject = "New sign-in to your Netflix Clone account";

  const reasonList = reasons.length
    ? `<ul style="margin:0 0 16px 18px;padding:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:22px;color:#333333;">${reasons
        .map((r) => `<li>${escapeHtml(r)}</li>`)
        .join("")}</ul>`
    : "";

  const html = layout({
    preheader: `New sign-in from ${deviceLabel || "an unknown device"} (${location || "unknown location"}).`,
    body: [
      heading("New sign-in to your account"),
      paragraph(`Hi ${escapeHtml(firstName)}, we noticed a sign-in that looks different from your usual ones:`),
      detailsTable([
        ["Device", deviceLabel || "Unknown device"],
        ["Approx. location", location || "Unknown"],
        ["IP address", ipMasked || "Unknown"],
        ["Time", when],
      ]),
      reasons.length ? paragraph("<strong>Why we're telling you:</strong>") : "",
      reasonList,
      paragraph(
        "<strong>If this was you</strong>, no action is needed. Location is approximate and can be wrong when you use a VPN, a shared network or mobile data.",
      ),
      paragraph("<strong>If this wasn't you</strong>, secure your account right away. This signs out every device and asks you to set a new password:"),
      button("This wasn't me", revokeUrl),
      paragraph(
        `<span style="font-size:13px;color:#777777;">The link works once and expires in 48 hours. You can also review and sign out devices yourself on the <a href="${escapeHtml(manageUrl)}" style="color:#e50914;">Manage devices</a> page.</span>`,
      ),
    ].join(""),
    footerNote: "This is a security alert. You can change what triggers these alerts under Account → Security.",
  });

  const text = [
    "New sign-in to your account",
    "",
    `Hi ${firstName}, we noticed a sign-in that looks different from your usual ones:`,
    `  Device:   ${deviceLabel || "Unknown device"}`,
    `  Location: ${location || "Unknown"} (approximate)`,
    `  IP:       ${ipMasked || "Unknown"}`,
    `  Time:     ${when}`,
    "",
    ...(reasons.length ? ["Why we're telling you:", ...reasons.map((r) => `  - ${r}`), ""] : []),
    "If this was you, no action is needed. Location can be wrong when you use a VPN or shared network.",
    "",
    "If this wasn't you, secure your account (signs out every device and asks for a new password):",
    revokeUrl,
    "(single use, expires in 48 hours)",
    "",
    `Manage devices: ${manageUrl}`,
    textFooter(),
  ].join("\n");

  return { subject, html, text };
};
