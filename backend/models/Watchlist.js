import mongoose from "mongoose";

const watchlistSchema = new mongoose.Schema(
  {
    profile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Profile",
      required: true,
      index: true,
    },

    // Exactly one of movie / series is set (checked in the hook below).
    movie: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Movie",
      index: true,
    },

    series: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Series",
    },

    addedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  },
);

watchlistSchema.pre("validate", function () {
  const hasMovie = Boolean(this.movie);
  const hasSeries = Boolean(this.series);
  if (hasMovie === hasSeries) this.invalidate("movie", "A watchlist entry needs exactly one of movie or series");
});

// Two PARTIAL unique indexes instead of one plain (profile, movie) index: a series entry has no movie, and
// a plain unique index would treat every `movie: null` of a profile as the same key.
// The old index (profile_1_movie_1) is dropped by scripts/migrate-task5.js.
watchlistSchema.index(
  { profile: 1, movie: 1 },
  { unique: true, name: "watchlist_profile_movie_uq", partialFilterExpression: { movie: { $type: "objectId" } } },
);
watchlistSchema.index(
  { profile: 1, series: 1 },
  { unique: true, name: "watchlist_profile_series_uq", partialFilterExpression: { series: { $type: "objectId" } } },
);
watchlistSchema.index({ profile: 1, addedAt: -1 }); // My List order

watchlistSchema.index({ addedAt: -1 }); // admin analytics
export default mongoose.model("Watchlist", watchlistSchema);
