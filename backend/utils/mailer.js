import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nodemailer from "nodemailer";
import { env } from "../config/env.js";

const MAIL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../tmp/mail");

let smtpTransporter = null;
const getSmtp = () => {
  if (!smtpTransporter) {
    smtpTransporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
      // A hung provider must fail fast so the retry worker keeps moving.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return smtpTransporter;
};

const safeName = (s) => String(s).replace(/[^a-z0-9_-]/gi, "_");

// MAIL_TRANSPORT=console: write the full message (html + text) to backend/tmp/mail/
// so everything is testable without SMTP. The CONSOLE only gets recipient, subject
// and file path, never the body, because the body can contain a signed link.
const sendToConsole = async ({ to, subject, html, text, template }) => {
  await fs.mkdir(MAIL_DIR, { recursive: true });
  const base = `${Date.now()}-${safeName(template || "mail")}`;
  const htmlPath = path.join(MAIL_DIR, `${base}.html`);
  await fs.writeFile(htmlPath, html, "utf8");
  await fs.writeFile(path.join(MAIL_DIR, `${base}.txt`), `To: ${to}\nSubject: ${subject}\n\n${text}`, "utf8");
  console.log(`[mail:console] to=${to} subject="${subject}" file=${htmlPath}`);
  return { messageId: `console-${base}` };
};

export const sendMail = async (message) => {
  if (env.MAIL_TRANSPORT === "smtp") {
    return getSmtp().sendMail({
      from: env.MAIL_FROM,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
  }
  return sendToConsole(message);
};

// Startup check: warn, never crash (a mail outage must not stop the API).
export const verifyMailTransport = async () => {
  if (env.MAIL_TRANSPORT !== "smtp") {
    console.log("[mail] using console transport (messages are written to backend/tmp/mail)");
    return true;
  }
  try {
    await getSmtp().verify();
    console.log("[mail] SMTP connection verified");
    return true;
  } catch (error) {
    console.warn(`[mail] SMTP verify failed: ${error.message}. Emails will retry in the background.`);
    return false;
  }
};
