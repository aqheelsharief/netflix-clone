import mongoose from "mongoose";
import { CONTENT_TYPES } from "../config/constants.js";

// One row each time a profile STARTS watching something (deduplicated, see views controller).
// This is the source of truth for view counts and for analytics in Task 6.
const viewEventSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  profile: { type: mongoose.Schema.Types.ObjectId, ref: "Profile", required: true },
  contentType: { type: String, enum: CONTENT_TYPES, required: true },
  contentId: { type: mongoose.Schema.Types.ObjectId, required: true },
  session: { type: mongoose.Schema.Types.ObjectId, ref: "Session", default: null },
  at: { type: Date, default: Date.now, required: true },
});

viewEventSchema.index({ contentType: 1, contentId: 1, at: -1 });
viewEventSchema.index({ profile: 1, contentType: 1, contentId: 1, at: -1 });
viewEventSchema.index({ user: 1, at: -1 });

viewEventSchema.index({ at: -1 }); // admin analytics: range-only queries
export default mongoose.model("ViewEvent", viewEventSchema);
