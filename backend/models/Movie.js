import mongoose from "mongoose";
import { QUALITY_LADDER } from "../config/constants.js";

// MongoDB reads a field named "language" as the stemming language of a text index, so "Hindi" made inserts fail.
// Point that override at a field no document has.
export const TEXT_INDEX_OPTIONS = { default_language: "english", language_override: "searchLanguage" };

const movieSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      required: true,
      trim: true,
    },

    longDescription: {
      type: String,
      default: "",
      trim: true,
    },

    backdrop: {
      type: String,
      required: true,
    },

    poster: {
      type: String,
      required: true,
    },

    year: {
      type: Number,
      required: true,
    },

    rating: {
      type: String,
      required: true,
    },

    duration: {
      type: String,
      required: true,
    },

    genres: [
      {
        type: String,
        trim: true,
      },
    ],

    cast: [
      {
        type: String,
        trim: true,
      },
    ],

    match: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },

    isNewRelease: {
      type: Boolean,
      default: false,
    },

    isTop10: {
      type: Boolean,
      default: false,
    },

    videoUrl: {
      type: String,
      required: true,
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

    trailerUrl: {
      type: String,
      default: "",
    },

    director: {
      type: String,
      default: "",
    },

    language: {
      type: String,
      default: "English",
    },

    maturityRating: {
      type: String,
      default: "13+",
    },

    views: {
      type: Number,
      default: 0,
    },

    isPublished: {
      type: Boolean,
      default: true,
    },

    releaseDate: {
      type: Date,
      default: null,
    },

    // Set the first time the movie is published (Task 6 publishing view).
    publishedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

movieSchema.index({
  title: "text",
  description: "text",
}, TEXT_INDEX_OPTIONS);

movieSchema.index({
  genres: 1,
});

movieSchema.index({
  isTop10: 1,
});

movieSchema.index({
  isNewRelease: 1,
});

// Recommendation candidates: published titles of the allowed ratings, most viewed first (Task 1).
movieSchema.index({ isPublished: 1, maturityRating: 1, views: -1 });

movieSchema.index({ isPublished: 1, createdAt: -1 }); // admin list, publishing view
movieSchema.index({ views: -1 });

movieSchema.pre("save", function () {
  if (this.isPublished && !this.publishedAt) this.publishedAt = new Date();
});

export default mongoose.model("Movie", movieSchema);