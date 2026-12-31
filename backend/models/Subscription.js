import mongoose from "mongoose";
import {
  BILLING_PROVIDERS,
  LIVE_SUBSCRIPTION_STATUSES,
  PLAN_CODES,
  SUBSCRIPTION_STATUS,
} from "../config/constants.js";

/*
| One row per subscription a user ever started. Billing is ACCOUNT-level (shared by all profiles, Kids too).
|
| Safety lives in the indexes (there are no Mongo transactions, a local mongod is standalone):
|  - unique { userId } where isLive = true  -> at most one live subscription per user, even if two
|    "subscribe" clicks race. The loser gets duplicate-key (11000), mapped to SUBSCRIPTION_ALREADY_ACTIVE.
|  - sparse unique providerSubscriptionId   -> a gateway subscription maps to exactly one local row.
|  - `version` is a compare-and-set counter: every write is updateOne({ _id, version }, { $inc: { version: 1 } }).
|
| `isLive` is true while status is incomplete, active or past_due. Only the pure transitions in
| services/billing/pure.js change it; the validator below refuses a row where the two disagree.
*/
const subscriptionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },

    planCode: { type: String, required: true, enum: Object.values(PLAN_CODES) },
    // Price paid at purchase time, in paise. A later plan edit never changes what this user pays mid-cycle.
    priceSnapshotPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: "priceSnapshotPaise must be an integer" },
    },

    status: { type: String, required: true, enum: Object.values(SUBSCRIPTION_STATUS), default: "incomplete" },
    isLive: { type: Boolean, required: true, default: true },

    provider: { type: String, required: true, enum: BILLING_PROVIDERS },
    // default undefined (not null): a sparse index skips missing fields but indexes explicit nulls.
    providerSubscriptionId: { type: String, default: undefined },

    currentPeriodStart: { type: Date, default: null },
    currentPeriodEnd: { type: Date, default: null },
    pastDueSince: { type: Date, default: null },

    cancelAtPeriodEnd: { type: Boolean, default: false },
    canceledAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },

    // Scheduled downgrade. Applied by the renewal event, never by a timer.
    pendingPlanCode: { type: String, enum: [...Object.values(PLAN_CODES), null], default: null },
    pendingChangeAt: { type: Date, default: null },

    version: { type: Number, default: 0, min: 0 },
    // Provider timestamp of the last applied event. Older events never move status backwards.
    lastEventAt: { type: Date, default: null },
    lastReconciledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

subscriptionSchema.pre("validate", function () {
  const shouldBeLive = LIVE_SUBSCRIPTION_STATUSES.includes(this.status);
  if (this.isLive !== shouldBeLive) {
    this.invalidate("isLive", `isLive must be ${shouldBeLive} when status is ${this.status}`);
  }
  if (this.pendingPlanCode && !this.pendingChangeAt) {
    this.invalidate("pendingChangeAt", "pendingChangeAt is required when pendingPlanCode is set");
  }
});

// Equality filter on a boolean on purpose: older MongoDB versions reject richer partial filters.
subscriptionSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { isLive: true }, name: "subscription_one_live_per_user" },
);
subscriptionSchema.index({ providerSubscriptionId: 1 }, { unique: true, sparse: true });
// Scheduler sweeps: "everything in this status whose period ended".
subscriptionSchema.index({ status: 1, currentPeriodEnd: 1 });

subscriptionSchema.index({ planCode: 1, status: 1 }); // admin plan distribution
subscriptionSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

export default mongoose.model("Subscription", subscriptionSchema);
