import mongoose from "mongoose";
import {
  BILLING_PROVIDERS,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  PAYMENT_STATUS,
  PLAN_CODES,
} from "../config/constants.js";

/*
| One row per payment attempt that reached the gateway. Money is integer paise.
|
| NEVER stored: card numbers, VPA / UPI ids, signatures or raw gateway payloads.
| `failureCode` / `failureReason` come from the gateway for our logs; the API shows only a generic message.
|
| Idempotency: sparse unique providerPaymentId (one row per gateway payment, however many times the
| webhook, the verify call and reconciliation report it) and sparse unique receiptNumber.
*/
const integerPaise = { type: Number, min: 0, validate: { validator: Number.isInteger, message: "must be an integer" } };

const paymentSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription", required: true, index: true },

    kind: { type: String, required: true, enum: PAYMENT_KINDS },
    planCode: { type: String, required: true, enum: Object.values(PLAN_CODES) },

    amountPaise: { ...integerPaise, required: true },
    refundedPaise: { ...integerPaise, default: 0 },
    currency: { type: String, default: "INR", enum: ["INR"] },

    status: { type: String, required: true, enum: Object.values(PAYMENT_STATUS), default: "created" },

    provider: { type: String, required: true, enum: BILLING_PROVIDERS },
    // Sparse-unique keys: default undefined so rows without a value are not indexed at all.
    providerPaymentId: { type: String, default: undefined },
    providerOrderId: { type: String, default: undefined },
    providerInvoiceId: { type: String, default: undefined },

    method: { type: String, enum: [...PAYMENT_METHODS, null], default: null },

    failureCode: { type: String, default: null },
    failureReason: { type: String, default: null },

    capturedAt: { type: Date, default: null },
    // The period this payment bought.
    periodStart: { type: Date, default: null },
    periodEnd: { type: Date, default: null },

    receiptNumber: { type: String, default: undefined },
  },
  { timestamps: true },
);

paymentSchema.pre("validate", function () {
  if (this.refundedPaise > this.amountPaise) {
    this.invalidate("refundedPaise", "refundedPaise cannot exceed amountPaise");
  }
});

paymentSchema.index({ userId: 1, createdAt: -1 });
paymentSchema.index({ providerPaymentId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ receiptNumber: 1 }, { unique: true, sparse: true });

paymentSchema.index({ createdAt: -1 }); // admin lists and failed-payment analytics
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ capturedAt: -1 }); // revenue by date
paymentSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

export default mongoose.model("Payment", paymentSchema);
