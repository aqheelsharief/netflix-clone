import mongoose from "mongoose";

// Outbox + audit trail for every email. The unique `dedupeKey` is what makes
// "welcome email once per user" and "same alert never twice" work.
const emailLogSchema = new mongoose.Schema(
  {
    to: { type: String, required: true },
    template: { type: String, required: true },
    // Template variables. Cleared once the mail is sent so a live link is not kept around.
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    dedupeKey: { type: String, default: undefined },
    status: {
      type: String,
      enum: ["pending", "sending", "sent", "failed", "dead"],
      default: "pending",
    },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: "" },
    nextAttemptAt: { type: Date, default: Date.now },
    sendingAt: { type: Date, default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// sparse: rows without a dedupeKey are allowed in any number
emailLogSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });
emailLogSchema.index({ status: 1, nextAttemptAt: 1 });

export default mongoose.model("EmailLog", emailLogSchema);
