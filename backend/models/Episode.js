import mongoose from "mongoose";
import { QUALITY_LADDER } from "../config/constants.js";

const isHttpUrl = (value) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

// The shape upload.middleware.js produces: /uploads/videos/video-<uuid>.<ext>. Validating it here means a
// request body can never inject another path or an external URL (path traversal / SSRF).
export const EPISODE_VIDEO_URL = /^\/uploads\/videos\/video-[0-9a-f-]{36}\.(mp4|webm|mov|mkv|mpeg)$/;

const episodeSchema = new mongoose.Schema(
  {
    // Copied from the loaded Season document, never from the request body.
    series: { type: mongoose.Schema.Types.ObjectId, ref: "Series", required: true },
    // Set from the URL; IMMUTABLE (S41).
    season: { type: mongoose.Schema.Types.ObjectId, ref: "Season", required: true },
    // Denormalized copy of season.seasonNumber (S1): lists and Continue Watching need no join.
    seasonNumber: {
      type: Number,
      required: true,
      validate: { validator: Number.isInteger, message: "seasonNumber must be a whole number" },
    },
    episodeNumber: {
      type: Number,
      required: [true, "Episode number is required"],
      validate: { validator: (n) => Number.isInteger(n) && n >= 1 && n <= 999, message: "Episode number must be a whole number from 1 to 999" },
    },

    title: { type: String, required: [true, "Title is required"], trim: true, minlength: 1, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 1500, default: "" },
    // Seconds, not the movie's "2h 14m" string: progress and next-episode logic need numbers (S4).
    durationSec: { type: Number, required: [true, "Duration is required"], min: 1, max: 86400 },
    thumbnail: {
      type: String,
      required: [true, "Thumbnail URL is required"],
      trim: true,
      validate: { validator: isHttpUrl, message: "thumbnail must be a valid http or https URL" },
    },
    // Set only by the upload pipeline.
    videoUrl: {
      type: String,
      required: [true, "Video is required"],
      validate: { validator: (v) => EPISODE_VIDEO_URL.test(v), message: "videoUrl is not an uploaded video path" },
    },
    // Pre-made files at different qualities (Task 4). Optional: content without it plays its single videoUrl
    // and its plan quality cap cannot be enforced. `filename` is a bare file name inside the videos folder.
    renditions: {
      type: [
        {
          _id: false,
          quality: { type: Number, required: true, enum: QUALITY_LADDER },
          filename: { type: String, required: true, match: [/^[A-Za-z0-9][A-Za-z0-9._-]*\.(mp4|webm|mov|mkv|mpeg)$/i, "filename must be a plain video file name"] },
        },
      ],
      default: undefined,
      validate: {
        validator: (list) => !list || new Set(list.map((r) => r.quality)).size === list.length,
        message: "renditions must have one file per quality",
      },
    },

    // A future date hides the episode from viewers (S8).
    releaseDate: { type: Date, default: null },

    // Skip intro (S20): both set or both empty.
    introStartSec: { type: Number, min: 0, default: null },
    introEndSec: { type: Number, default: null },

    isPublished: { type: Boolean, default: false },
    views: { type: Number, min: 0, default: 0 },
  },
  { timestamps: true, collection: "episodes" },
);

episodeSchema.pre("validate", function () {
  const hasStart = this.introStartSec !== null && this.introStartSec !== undefined;
  const hasEnd = this.introEndSec !== null && this.introEndSec !== undefined;
  if (!hasStart && !hasEnd) return;
  const duration = this.durationSec;
  const ok = hasStart && hasEnd && this.introStartSec >= 0 && this.introStartSec < this.introEndSec &&
    (typeof duration !== "number" || this.introEndSec <= duration);
  if (!ok) this.invalidate("introEndSec", "Intro end must be after intro start and inside the episode");
});

episodeSchema.index({ season: 1, episodeNumber: 1 }, { unique: true, name: "episode_season_number_uq" }); // duplicate guard (S7)
episodeSchema.index({ series: 1, seasonNumber: 1, episodeNumber: 1 }); // next / previous, Continue Watching
episodeSchema.index({ season: 1, isPublished: 1, episodeNumber: 1 }); // viewer episode list

episodeSchema.index({ isPublished: 1, createdAt: -1 }); // admin list
export default mongoose.model("Episode", episodeSchema);
