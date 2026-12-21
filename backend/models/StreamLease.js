import mongoose from "mongoose";
import { PLAYABLE_CONTENT_TYPES, QUALITY_LADDER } from "../config/constants.js";

/*
| "This login session is watching something right now." Used ONLY to count concurrent streams (D8).
|
| One lease per LOGIN SESSION (sid), not per profile or tab: two tabs in one browser share one slot.
| Created at stream-token mint, refreshed by POST /api/stream/heartbeat, valid for LEASE_TTL_SECONDS.
|
| The TTL monitor only runs about once a minute, so every query MUST also filter expiresAt > now.
| Never rely on the TTL index for correctness.
*/
const streamLeaseSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // The login `sid` string (Session.sid), the same value the JWT and the stream token carry.
    sessionId: { type: String, required: true },
    // For the "who is watching" line only.
    profileId: { type: mongoose.Schema.Types.ObjectId, ref: "Profile", required: true },

    contentType: { type: String, required: true, enum: PLAYABLE_CONTENT_TYPES },
    contentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    // Quality that was granted (null for legacy single-file content that cannot be capped).
    quality: { type: Number, enum: [...QUALITY_LADDER, null], default: null },

    lastSeenAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// One lease per login session: an upsert replaces what that session was playing.
streamLeaseSchema.index({ userId: 1, sessionId: 1 }, { unique: true });
streamLeaseSchema.index({ userId: 1, expiresAt: 1 });
streamLeaseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("StreamLease", streamLeaseSchema);
