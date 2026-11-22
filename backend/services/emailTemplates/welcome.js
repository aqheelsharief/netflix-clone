import { env } from "../../config/env.js";
import { button, escapeHtml, heading, layout, paragraph, textFooter } from "./layout.js";

// data: { name }
export const render = ({ name }) => {
  const firstName = String(name || "there").trim().split(/\s+/)[0];
  const url = env.CLIENT_URL;
  const subject = `Welcome to Netflix Clone, ${firstName}!`;

  const html = layout({
    preheader: "Your account is ready. Pick a profile and start watching.",
    body: [
      heading(`Welcome, ${firstName}!`),
      paragraph(
        "Your account has been created and you're all set. Pick a profile, browse the catalogue and press play whenever you're ready.",
      ),
      paragraph(
        "We created two profiles for you: one with your name and a Kids profile with age-appropriate content only.",
      ),
      button("Start watching", url),
      paragraph(
        `<span style="color:#777777;font-size:13px;">Button not working? Copy this link into your browser:<br>${escapeHtml(url)}</span>`,
      ),
      paragraph(
        `<span style="color:#777777;font-size:13px;">Tip: you can see and manage every device signed in to your account under <strong>Account &rarr; Devices</strong>.</span>`,
      ),
    ].join(""),
    footerNote: "This is a one-time welcome message.",
  });

  const text = [
    `Welcome, ${firstName}!`,
    "",
    "Your account has been created and you're all set. Pick a profile, browse the catalogue and press play.",
    "We created two profiles for you: one with your name and a Kids profile.",
    "",
    `Start watching: ${url}`,
    "",
    "Tip: manage the devices signed in to your account under Account > Devices.",
    textFooter(),
  ].join("\n");

  return { subject, html, text };
};
