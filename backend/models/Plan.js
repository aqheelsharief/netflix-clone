import mongoose from "mongoose";
import { PLAN_CODES, QUALITY_LADDER } from "../config/constants.js";

// A purchasable plan. Subscriptions never point at a live Plan price: they copy the price when bought
// (Subscription.priceSnapshotPaise), so editing a plan here changes only future purchases.
const planSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      enum: Object.values(PLAN_CODES),
    },
    name: { type: String, required: true, trim: true },
    // Integer paise (14900 = Rs 149.00). No floats anywhere in billing.
    pricePaise: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: "pricePaise must be an integer" },
    },
    currency: { type: String, default: "INR", enum: ["INR"] },
    maxStreams: {
      type: Number,
      required: true,
      min: 1,
      max: 10,
      validate: { validator: Number.isInteger, message: "maxStreams must be an integer" },
    },
    maxQuality: { type: Number, required: true, enum: QUALITY_LADDER },
    // 1 basic, 2 standard, 3 premium. Upgrade vs downgrade is decided by rank, never by price.
    rank: { type: Number, required: true, unique: true },
    // Inactive plans cannot be bought; people who already hold one keep it.
    active: { type: Boolean, default: true },
    razorpayPlanId: { type: String, default: undefined },
    features: { type: [String], default: [] },
  },
  { timestamps: true },
);

planSchema.set("toJSON", {
  transform: (_doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

export default mongoose.model("Plan", planSchema);
