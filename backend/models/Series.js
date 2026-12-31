import mongoose from "mongoose";
import { MATURITY_LEVELS, SERIES_STATUSES } from "../config/constants.js";

// Poster, backdrop and trailer are plain URL strings (decision S6); only episode VIDEOS are uploaded.
const isHttpUrl = (value) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};
const urlField = { validator: isHttpUrl, message: "{PATH} must be a valid http or https URL" };

const uniqueCleanList = (list = []) => {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const text = String(item ?? "").trim();
    const key = text.toLowerCase();
    if (text && !seen.has(key)) {
      seen.add(key);
      out.push(text);
    }
  }
  return out;
};

const seriesSchema = new mongoose.Schema(
  {
    title: { type: String, required: [true, "Title is required"], trim: true, minlength: 1, maxlength: 120 },
    description: { type: String, required: [true, "Description is required"], trim: true, maxlength: 500 },
    longDescription: { type: String, trim: true, maxlength: 3000, default: "" },

    poster: { type: String, required: [true, "Poster URL is required"], trim: true, validate: urlField },
    backdrop: { type: String, required: [true, "Backdrop URL is required"], trim: true, validate: urlField },

    genres: {
      type: [{ type: String, trim: true, maxlength: 30 }],
      default: [],
      validate: { validator: (list) => list.length <= 8, message: "At most 8 genres" },
    },
    cast: {
      type: [{ type: String, trim: true, maxlength: 60 }],
      default: [],
      validate: { validator: (list) => list.length <= 30, message: "At most 30 cast members" },
    },

    releaseYear: {
      type: Number,
      required: [true, "Release year is required"],
      validate: {
        validator: (year) => Number.isInteger(year) && year >= 1900 && year <= new Date().getFullYear() + 2,
        message: "Release year must be a whole year between 1900 and next year + 1",
      },
    },
    // Governs EVERY episode of the series (S5): episodes have no rating of their own.
    maturityRating: { type: String, enum: MATURITY_LEVELS, required: true, default: "13+" },
    language: { type: String, trim: true, maxlength: 40, default: "English" },
    creator: { type: String, trim: true, maxlength: 100, default: "" },
    trailerUrl: { type: String, trim: true, default: "", validate: { validator: (v) => v === "" || isHttpUrl(v), message: urlField.message } },
    status: { type: String, enum: SERIES_STATUSES, default: "ongoing" },

    match: { type: Number, min: 0, max: 100, default: 0 },
    isNewRelease: { type: Boolean, default: false },
    isTop10: { type: Boolean, default: false },
    views: { type: Number, min: 0, default: 0 },

    // Drafts are invisible (S2). publishedAt is set the FIRST time it becomes true and never cleared.
    isPublished: { type: Boolean, default: false },
    publishedAt: { type: Date, default: null },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "series" },
);

// Clean tags before validation so " Drama", "drama" and "DRAMA" become one entry (case-insensitive).
seriesSchema.pre("validate", function () {
  this.genres = uniqueCleanList(this.genres);
  this.cast = uniqueCleanList(this.cast);
  if (this.isPublished && !this.publishedAt) this.publishedAt = new Date();
});

seriesSchema.index({ title: "text", description: "text" }, { weights: { title: 5, description: 1 }, name: "series_text", default_language: "english", language_override: "searchLanguage" });
// Duplicate guard (S7): same title + year, ignoring upper/lower case. The index is the real guarantee.
seriesSchema.index({ title: 1, releaseYear: 1 }, { unique: true, collation: { locale: "en", strength: 2 }, name: "series_title_year_uq" });
seriesSchema.index({ isPublished: 1, publishedAt: -1 });
seriesSchema.index({ genres: 1 });
seriesSchema.index({ isTop10: 1 });
seriesSchema.index({ isNewRelease: 1 });

seriesSchema.index({ isPublished: 1, createdAt: -1 }); // admin list
export default mongoose.model("Series", seriesSchema);
