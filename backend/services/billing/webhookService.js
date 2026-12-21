/*
| webhookService.handle({ rawBody, headers }): the HTTP-facing entry for gateway events.
|
|  1. Verify the signature over the RAW bytes (a bad one touches nothing, throws WEBHOOK_SIGNATURE_INVALID 400).
|  2. Parse. The event id is x-razorpay-event-id, or sha256(rawBody) when the header is missing.
|  3. Take the lock by inserting a WebhookEvent row. A duplicate key means someone saw it before:
|       processed / ignored            -> { status: "duplicate" }
|       processing, lock still valid   -> { status: "in_progress" }
|       failed, or an expired lock     -> take over with a conditional update (losing that race = in_progress)
|  4. null parse or an event older than 48 h -> ignored (reconciliation recovers anything real; the age rule
|     also blocks replaying old captured bodies after the 30-day TTL removes the row).
|  5. applyEvent. Success marks processed; a throw marks failed and rethrows (controller answers 500).
|
| retryStale() re-runs failed events and expired locks from the stored payload, at most 5 attempts.
*/
import HttpError from "../../utils/HttpError.js";
import { sha256Hex } from "./providers/signing.js";

const LOCK_MS = 60_000;
const STALE_EVENT_MS = 48 * 60 * 60 * 1000;
export const WEBHOOK_MAX_ATTEMPTS = 5;
const isDuplicateKey = (error) => error?.code === 11000;
const truncate = (text) => String(text ?? "").slice(0, 300);

export const createWebhookService = ({ provider, webhookEvents, applyEvent, now, log = console }) => {
  const lockUntil = () => new Date(now().getTime() + LOCK_MS);

  const finish = (eventId, patch) => webhookEvents.update(eventId, { lockedUntil: null, processedAt: now(), ...patch });

  // Runs one locked event. Returns the HTTP-level result, rethrows apply errors after marking the row failed.
  const run = async (eventId, event) => {
    if (!event) {
      await finish(eventId, { status: "ignored", error: "unhandled_event" });
      return { status: "ignored", reason: "unhandled_event" };
    }
    const created = event.createdAt instanceof Date ? event.createdAt.getTime() : null;
    if (created !== null && now().getTime() - created > STALE_EVENT_MS) {
      await finish(eventId, { status: "ignored", error: "stale" });
      return { status: "ignored", reason: "stale" };
    }
    try {
      const result = await applyEvent({ event, source: "webhook" });
      if (result.ignored) {
        await finish(eventId, { status: "ignored", error: truncate(result.ignored) });
        return { status: "ignored", reason: result.ignored };
      }
      await finish(eventId, { status: "processed", error: "" });
      return { status: "processed" };
    } catch (error) {
      // Log the id and message only: never the payload, never anything that came from the gateway body.
      log.error(`[webhook] event ${eventId} failed: ${truncate(error?.message)}`);
      await webhookEvents.update(eventId, { status: "failed", lockedUntil: null, error: truncate(error?.message) });
      throw error;
    }
  };

  const handle = async ({ rawBody, headers = {} }) => {
    const signature = headers["x-razorpay-signature"];
    if (!provider.verifyWebhookSignature(rawBody, signature)) {
      throw new HttpError(400, "Invalid webhook signature", "WEBHOOK_SIGNATURE_INVALID");
    }

    const bytes = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody));
    let body;
    try {
      body = JSON.parse(bytes.toString("utf8"));
    } catch {
      return { status: "ignored", reason: "unparseable" };
    }
    if (!body || typeof body !== "object") return { status: "ignored", reason: "unparseable" };

    const headerId = headers["x-razorpay-event-id"];
    const eventId = typeof headerId === "string" && headerId ? headerId : `body:${sha256Hex(bytes)}`;
    const event = provider.parseWebhook(bytes, { ...headers, "x-razorpay-event-id": eventId });

    const row = {
      eventId,
      provider: provider.name,
      type: typeof body.event === "string" ? body.event.slice(0, 80) : "unknown",
      status: "processing",
      attempts: 1,
      lockedUntil: lockUntil(),
      payload: body,
      receivedAt: now(),
    };

    try {
      await webhookEvents.insert(row);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const existing = await webhookEvents.findByEventId(eventId);
      if (!existing) return { status: "in_progress" };
      if (existing.status === "processed" || existing.status === "ignored") return { status: "duplicate" };
      const lockValid = existing.status === "processing" && existing.lockedUntil && existing.lockedUntil.getTime() > now().getTime();
      if (lockValid) return { status: "in_progress" };
      const claimed = await webhookEvents.claim(eventId, existing, { lockedUntil: lockUntil(), status: "processing" });
      if (!claimed) return { status: "in_progress" };
    }
    return run(eventId, event);
  };

  // Re-runs failed events and expired locks from the stored payload. Never throws.
  const retryStale = async ({ limit = 50 } = {}) => {
    const rows = await webhookEvents.listRetryable({ now: now(), maxAttempts: WEBHOOK_MAX_ATTEMPTS, limit });
    const summary = { found: rows.length, processed: 0, failed: 0, skipped: 0 };
    for (const row of rows) {
      const claimed = await webhookEvents.claim(row.eventId, row, { lockedUntil: lockUntil(), status: "processing" });
      if (!claimed) {
        summary.skipped += 1;
        continue;
      }
      try {
        const event = provider.parseWebhook(Buffer.from(JSON.stringify(row.payload ?? {})), { "x-razorpay-event-id": row.eventId });
        await run(row.eventId, event);
        summary.processed += 1;
      } catch {
        summary.failed += 1; // run() already logged and marked the row failed
      }
    }
    return summary;
  };

  return { handle, retryStale };
};
