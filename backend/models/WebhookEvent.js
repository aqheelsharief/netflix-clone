import mongoose from "mongoose";
import { BILLING_PROVIDERS, WEBHOOK_EVENT_TTL_DAYS, WEBHOOK_STATUS } from "../config/constants.js";

/*
| One row per gateway event we received. `eventId` (the x-razorpay-event-id header, or a body hash) is the
| idempotency key: a replay hits the unique index and changes nothing.
|
| `payload` is the parsed body. It can hold customer details, so it is never returned by any API
| (the admin viewer in Task 6 must show a sanitised copy). Rows expire after 30 days (TTL on receivedAt).
*/
const webhookEventSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true },
    provider: { type: String, required: true, enum: BILLING_PROVIDERS },
    type: { type: String, required: true },

    status: { type: String, required: true, enum: Object.values(WEBHOOK_STATUS), default: "received" },
    attempts: { type: Number, default: 0, min: 0 },
    // Processing lease (60 s): another worker may take over a stuck "processing" row after it expires.
    lockedUntil: { type: Date, default: null },

    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Last error message, truncated to 500 characters.
    error: { type: String, default: "", maxlength: 500 },

    receivedAt: { type: Date, required: true, default: Date.now },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// The TTL monitor runs about once a minute: it only tidies, nothing relies on it for correctness.
webhookEventSchema.index({ receivedAt: 1 }, { expireAfterSeconds: WEBHOOK_EVENT_TTL_DAYS * 24 * 60 * 60 });
// Retry sweep: "failed, or processing with an expired lock, oldest first".
webhookEventSchema.index({ status: 1, receivedAt: 1 });

export default mongoose.model("WebhookEvent", webhookEventSchema);
