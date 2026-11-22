// Usage: npm run preview:emails   -> writes every template to tmp/mail-preview/*.html
// Open the files in a browser to screenshot them for your evidence folder.
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { renderTemplate, templateNames } from "../services/emailTemplates/index.js";

const outDir = path.resolve("tmp/mail-preview");
await fs.mkdir(outDir, { recursive: true });

const sample = {
  name: "Aqheel Khan",
  deviceLabel: "Chrome on Windows",
  location: "Hyderabad, IN",
  ipMasked: "49.37.*.*",
  at: new Date().toISOString(),
  reasons: [
    "Signed in from a device we haven't seen before",
    "Signed in from a country we haven't seen before (this can also be a VPN or travel)",
  ],
  revokeUrl: "http://localhost:3000/security/revoke?token=SAMPLE",
  resetUrl: "http://localhost:3000/reset-password?token=SAMPLE",
  attempts: 5,
  lockMinutes: 15,
};

for (const name of templateNames) {
  const { subject, html, text } = renderTemplate(name, sample);
  await fs.writeFile(path.join(outDir, `${name}.html`), html, "utf8");
  await fs.writeFile(path.join(outDir, `${name}.txt`), `Subject: ${subject}\n\n${text}`, "utf8");
  console.log(`${name.padEnd(18)} ${subject}`);
}
console.log(`\nWritten to ${outDir}`);
