import mongoose from "mongoose";
import { CONTENT_TYPES } from "../config/constants.js";

// One row per PROFILE and title: the same account's Kids profile and main profile
// never share progress. `user` is stored too (ownership checks, heartbeat for billing later).
const playbackProgressSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    profile: { type: mongoose.Schema.Types.ObjectId, ref: "Profile", required: true },

    contentType: { type: String, enum: CONTENT_TYPES, required: true },
    // Not a `ref`: it points at a Movie today and at an Episode after Task 5.
    contentId: { type: mongoose.Schema.Types.ObjectId, required: true },

    positionSec: { type: Number, required: true, min: 0 },
    durationSec: { type: Number, required: true, min: 0 },
    percent: { type: Number, required: true, min: 0, max: 100 },

    completed: { type: Boolean, default: false },
    // Time of the last save that was at/over the threshold (cleared when rewatching restarts).
    completedAt: { type: Date, default: null },
    // "Remove from Continue Watching": hidden until the next save.
    hidden: { type: Boolean, default: false },

    // Server time of the last accepted save: Continue Watching is ordered by this.
    lastPlayedAt: { type: Date, required: true },
    // The client's clock at save time. Used ONLY to decide which of two saves is newer.
    clientUpdatedAt: { type: Date, default: null },
    // Which login session wrote it (Task 4 counts concurrent streams from this heartbeat).
    lastSessionId: { type: mongoose.Schema.Types.ObjectId, ref: "Session", default: null },
  },
  { timestamps: true },
);

playbackProgressSchema.index(
  { profile: 1, contentType: 1, contentId: 1 },
  { unique: true },
);
playbackProgressSchema.index({ profile: 1, completed: 1, hidden: 1, lastPlayedAt: -1 });
playbackProgressSchema.index({ user: 1, lastPlayedAt: -1 });
playbackProgressSchema.index({ lastSessionId: 1, lastPlayedAt: -1 });

export default mongoose.model("PlaybackProgress", playbackProgressSchema);
