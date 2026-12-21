// Usage:  npm run billing:sign -- event.json [--event-id evt_1] [--url http://localhost:5000/api/billing/webhook]
//         npm run billing:sign -- --init        (writes sample event files to scripts/samples/)
// Signs the file's exact bytes with SIMULATED_WEBHOOK_SECRET and prints the curl command. Never re-serializes the JSON.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, runCli } from "./lib/billingCli.js";
import { hmacHex, sha256Hex } from "../services/billing/providers/signing.js";

export const USAGE = `Sign a webhook body for manual curl tests (simulated gateway secret).

  node scripts/signWebhook.js <event.json> [--event-id <id>] [--url <webhook url>]
  node scripts/signWebhook.js --init

  --init      write sample event files to scripts/samples/
  --event-id  default: evt_manual_ + first 12 hex of the body's SHA-256 (same body = same id = a duplicate)
  --url       default: http://localhost:<PORT>/api/billing/webhook`;

export const signBytes = (secret, bytes) => hmacHex(secret, bytes);
export const defaultEventId = (bytes) => `evt_manual_${sha256Hex(bytes).slice(0, 12)}`;

export const buildCurl = ({ url, file, signature, eventId }) => {
  if (/["`$\\\n\r]/.test(file)) throw new Error("File path contains characters that are unsafe in a shell command");
  return [
    `curl -i -X POST "${url}"`,
    `-H "Content-Type: application/json"`,
    `-H "x-razorpay-signature: ${signature}"`,
    `-H "x-razorpay-event-id: ${eventId}"`,
    `--data-binary @"${file}"`,
  ].join(" ");
};

const now = () => Math.floor(Date.now() / 1000);
const entity = (extra) => ({ entity: "subscription", plan_id: "plan_standard", current_start: now(), current_end: now() + 30 * 86400, paid_count: 2, ended_at: null, has_scheduled_changes: false, notes: { appSubscriptionId: "REPLACE_WITH_SUBSCRIPTION_ID", userId: "REPLACE_WITH_USER_ID", planCode: "standard" }, ...extra });
const sub = (extra) => ({ id: "REPLACE_WITH_PROVIDER_SUBSCRIPTION_ID", ...entity(extra) });
const pay = (extra) => ({ id: `pay_manual_${Date.now()}`, entity: "payment", amount: 29900, currency: "INR", status: "captured", order_id: null, invoice_id: `inv_manual_${Date.now()}`, method: "card", error_code: null, error_description: null, notes: [], created_at: now(), ...extra });

export const sampleEvents = () => ({
  "subscription.charged.json": { entity: "event", account_id: "acc_simulated", event: "subscription.charged", payload: { subscription: { entity: sub({ status: "active" }) }, payment: { entity: pay({}) } }, created_at: now() },
  "payment.failed.json": { entity: "event", account_id: "acc_simulated", event: "payment.failed", payload: { subscription: { entity: sub({ status: "pending" }) }, payment: { entity: pay({ status: "failed", error_code: "BAD_REQUEST_ERROR", error_description: "Payment failed (manual)" }) } }, created_at: now() },
  "subscription.cancelled.json": { entity: "event", account_id: "acc_simulated", event: "subscription.cancelled", payload: { subscription: { entity: sub({ status: "cancelled", ended_at: now() }) } }, created_at: now() },
  "subscription.halted.json": { entity: "event", account_id: "acc_simulated", event: "subscription.halted", payload: { subscription: { entity: sub({ status: "halted" }) } }, created_at: now() },
});

export const writeSamples = (dir, files = sampleEvents()) => {
  fs.mkdirSync(dir, { recursive: true });
  return Object.entries(files).map(([name, body]) => {
    const target = path.join(dir, name);
    fs.writeFileSync(target, `${JSON.stringify(body, null, 2)}\n`);
    return target;
  });
};

if (isMain(import.meta.url)) {
  await runCli({
    usage: USAGE,
    needsDb: false,
    spec: { init: { type: "boolean" }, "event-id": { type: "string" }, url: { type: "string" } },
    main: async ({ flags, positionals, log }) => {
      const { env } = await import("../config/env.js");
      const { WEBHOOK_PATH } = await import("../routes/billingWebhookRoute.js");
      if (flags.init) {
        const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "samples");
        for (const f of writeSamples(dir)) log(`wrote ${path.relative(process.cwd(), f)}`);
        log("Edit the REPLACE_WITH_* ids, then sign the file.");
        return 0;
      }
      const file = positionals[0];
      if (!file) throw new Error("Give the event file: node scripts/signWebhook.js event.json");
      const bytes = fs.readFileSync(file); // raw bytes, exactly what curl will send
      if (bytes.length === 0) throw new Error("The file is empty");
      const signature = signBytes(env.SIMULATED_WEBHOOK_SECRET, bytes);
      const eventId = flags["event-id"] ?? defaultEventId(bytes);
      const url = flags.url ?? `http://localhost:${env.PORT}${WEBHOOK_PATH}`;
      log(`signature: ${signature}`);
      log(`event id:  ${eventId}`);
      log(buildCurl({ url, file, signature, eventId }));
      return 0;
    },
  });
}
