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
    // Task 5: set ONLY on episode rows (stamped by the server from the resolved episode, never by the
    // client). Lets Continue Watching and Series Details find "the latest episode this profile played".
    series: { type: mongoose.Schema.Types.ObjectId, ref: "Series", default: undefined },
    // Which login session wrote it (Task 4 counts concurrent streams from this heartbeat).
    lastSessionId: { type: mongoose.Schema.Types.ObjectId, ref: "Session", default: null },
  },
  { timestamps: true },
);

// Episode rows need `series`; every other row must not have one.
playbackProgressSchema.pre("validate", function () {
  if (this.contentType === "episode") {
    if (!this.series) this.invalidate("series", "series is required for episode progress");
  } else if (this.series) {
    this.invalidate("series", "series is only allowed on episode progress");
  }
});

playbackProgressSchema.index(
  { profile: 1, contentType: 1, contentId: 1 },
  { unique: true },
);
playbackProgressSchema.index({ profile: 1, completed: 1, hidden: 1, lastPlayedAt: -1 });
playbackProgressSchema.index({ user: 1, lastPlayedAt: -1 });
playbackProgressSchema.index({ lastSessionId: 1, lastPlayedAt: -1 });
playbackProgressSchema.index(
  { profile: 1, series: 1, lastPlayedAt: -1 },
  { partialFilterExpression: { series: { $type: "objectId" } }, name: "progress_profile_series_played" },
);

export default mongoose.model("PlaybackProgress", playbackProgressSchema);
