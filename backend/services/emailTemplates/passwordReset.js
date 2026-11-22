import { button, escapeHtml, heading, layout, paragraph, textFooter } from "./layout.js";

// data: { name, resetUrl }
export const render = ({ name, resetUrl }) => {
  const firstName = String(name || "there").trim().split(/\s+/)[0];
  const subject = "Set a new password for your Netflix Clone account";

  const html = layout({
    preheader: "Your account was secured. Set a new password to sign in again.",
    body: [
      heading("Set a new password"),
      paragraph(
        `Hi ${escapeHtml(firstName)}, your account has been secured: <strong>every device was signed out</strong> and sign-in is paused until you choose a new password.`,
      ),
      button("Set a new password", resetUrl),
      paragraph(
        `<span style="font-size:13px;color:#777777;">This link works once and expires in 30 minutes. If it expires, try signing in with your current password and we'll send a fresh link.</span>`,
      ),
      paragraph(
        `<span style="font-size:13px;color:#777777;">Button not working? Copy this link:<br>${escapeHtml(resetUrl)}</span>`,
      ),
    ].join(""),
    footerNote: "If you did not request this, you can ignore this email, but we recommend choosing a new password.",
  });

  const text = [
    "Set a new password",
    "",
    `Hi ${firstName}, your account has been secured: every device was signed out and sign-in is paused until you choose a new password.`,
    "",
    `Set a new password: ${resetUrl}`,
    "(single use, expires in 30 minutes; if it expires, sign in with your current password and we'll send a new link)",
    textFooter(),
  ].join("\n");

  return { subject, html, text };
};
