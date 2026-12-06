import mongoose from "mongoose";

const isHttpUrl = (value) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const seasonSchema = new mongoose.Schema(
  {
    // Both set by the server (series from the URL, never from the body).
    series: { type: mongoose.Schema.Types.ObjectId, ref: "Series", required: true },
    // IMMUTABLE after creation (S41): episodes keep a copy of it, so changing it would make them drift.
    seasonNumber: {
      type: Number,
      required: [true, "Season number is required"],
      validate: { validator: (n) => Number.isInteger(n) && n >= 1 && n <= 99, message: "Season number must be a whole number from 1 to 99" },
    },
    title: { type: String, trim: true, maxlength: 100, default: "" }, // UI shows "Season N" when empty
    description: { type: String, trim: true, maxlength: 1000, default: "" },
    poster: { type: String, trim: true, default: "", validate: { validator: (v) => v === "" || isHttpUrl(v), message: "poster must be a valid http or https URL" } },
    releaseDate: { type: Date, default: null },
    isPublished: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "seasons" },
);

seasonSchema.index({ series: 1, seasonNumber: 1 }, { unique: true, name: "season_series_number_uq" });
seasonSchema.index({ series: 1, isPublished: 1, seasonNumber: 1 });

export default mongoose.model("Season", seasonSchema);
