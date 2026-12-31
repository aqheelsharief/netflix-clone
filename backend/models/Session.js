import mongoose from "mongoose";
import { REVOKE_REASONS } from "../config/constants.js";

// One document per login. The JWT carries only `sid`; this document is the
// source of truth for whether that login is still allowed.
//
// SECURITY: `sid` and `ip` are never returned by any API (see sessionService.toSessionItem).
const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    sid: { type: String, required: true, unique: true },

    deviceLabel: { type: String, default: "Unknown device" },
    deviceType: {
      type: String,
      enum: ["desktop", "mobile", "tablet", "other"],
      default: "other",
    },
    browser: { type: String, default: "Unknown" },
    os: { type: String, default: "Unknown" },
    fingerprint: { type: String, default: "" },

    ip: { type: String, default: "" }, // raw, server-side only
    ipMasked: { type: String, default: "Unknown" },
    country: { type: String, default: null },
    city: { type: String, default: null },
    location: { type: String, default: "Unknown" },

    lastActiveAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokeReason: { type: String, enum: [...REVOKE_REASONS, null], default: null },

    // TTL: MongoDB deletes the document at this moment (expiresAt + 30 days).
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true },
);

sessionSchema.index({ user: 1, revokedAt: 1, expiresAt: 1 });
sessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

sessionSchema.index({ lastActiveAt: -1 }); // admin "active now"
export default mongoose.model("Session", sessionSchema);
