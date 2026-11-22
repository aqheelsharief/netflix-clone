import mongoose from "mongoose";

// Bookkeeping for single-use email links. The JWT itself is never stored,
// only its id (jti); `usedAt` is flipped atomically on first use.
const securityTokenSchema = new mongoose.Schema(
  {
    jti: { type: String, required: true, unique: true },
    purpose: { type: String, enum: ["revoke", "reset"], required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    session: { type: mongoose.Schema.Types.ObjectId, ref: "Session", default: null },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

securityTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("SecurityToken", securityTokenSchema);
