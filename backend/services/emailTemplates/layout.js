import { env } from "../../config/env.js";

export const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Only http(s) URLs may become links (blocks javascript: and friends).
const safeUrl = (url) => (/^https?:\/\//i.test(String(url ?? "")) ? String(url) : "#");

export const formatIst = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return `${new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)} IST`;
};

const BRAND = "NETFLIX CLONE";
const RED = "#e50914";

export const button = (label, url, { color = RED } = {}) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0;">
  <tr><td style="background:${color};border-radius:4px;">
    <a href="${escapeHtml(safeUrl(url))}" style="display:inline-block;padding:12px 24px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a>
  </td></tr>
</table>`;

export const paragraph = (html) =>
  `<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:#333333;">${html}</p>`;

export const heading = (text) =>
  `<h1 style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:24px;line-height:30px;color:#111111;">${escapeHtml(text)}</h1>`;

export const detailsTable = (rows) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 20px;background:#f6f6f7;border-radius:6px;">
  ${rows
    .map(
      ([label, value]) => `<tr>
    <td style="padding:10px 16px;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#777777;width:130px;vertical-align:top;">${escapeHtml(label)}</td>
    <td style="padding:10px 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111111;font-weight:bold;">${escapeHtml(value)}</td>
  </tr>`,
    )
    .join("")}
</table>`;

// Shared shell: brand header, 600px card, footer. Works in Gmail (tables + inline CSS only).
export const layout = ({ preheader = "", body, footerNote = "" }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${BRAND}</title>
</head>
<body style="margin:0;padding:0;background:#f0f0f2;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f0f0f2;">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;">
      <tr><td style="background:#000000;padding:22px 32px;border-radius:8px 8px 0 0;">
        <span style="font-family:Arial,Helvetica,sans-serif;font-size:26px;font-weight:bold;letter-spacing:1px;color:${RED};">${BRAND}</span>
      </td></tr>
      <tr><td style="background:#ffffff;padding:32px;">
        ${body}
      </td></tr>
      <tr><td style="background:#fafafa;padding:20px 32px;border-top:1px solid #eeeeee;border-radius:0 0 8px 8px;">
        <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#888888;">
          ${footerNote ? `${footerNote}<br>` : ""}
          You are receiving this email because of activity on your ${BRAND} account.<br>
          <a href="${escapeHtml(safeUrl(env.CLIENT_URL))}" style="color:#888888;">${escapeHtml(env.CLIENT_URL)}</a>
        </p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;

export const textFooter = () =>
  `\n--\n${BRAND}\nYou are receiving this email because of activity on your account.\n${env.CLIENT_URL}\n`;
