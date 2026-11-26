import mongoose from "mongoose";
import { CONTENT_TYPES } from "../config/constants.js";

// One document per PROFILE and title (decision 2):
//   sentiment: not_interested | more_like_this | null  (the two exclude each other automatically)
//   watched:   "Already Watched", independent of sentiment
// A row with sentiment null AND watched false is deleted, never kept empty.
const feedbackSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    profile: { type: mongoose.Schema.Types.ObjectId, ref: "Profile", required: true },
    contentType: { type: String, enum: CONTENT_TYPES, default: "movie" },
    // Not a `ref`: points at a Movie now, at a series later (Task 5).
    contentId: { type: mongoose.Schema.Types.ObjectId, required: true },
    sentiment: { type: String, enum: ["not_interested", "more_like_this", null], default: null },
    sentimentAt: { type: Date, default: null },
    watched: { type: Boolean, default: false },
    watchedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

feedbackSchema.index({ profile: 1, contentType: 1, contentId: 1 }, { unique: true });
feedbackSchema.index({ profile: 1, sentiment: 1 });
feedbackSchema.index({ contentType: 1, contentId: 1 }); // cleanup now, admin analytics later

export default mongoose.model("Feedback", feedbackSchema);
