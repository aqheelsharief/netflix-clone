import Movie from "../../models/Movie.js";
import Watchlist from "../../models/Watchlist.js";
import { getWatchSignals } from "../progressService.js";
import { listFeedback, mongoFeedbackStore } from "../feedbackService.js";
import { fetchMovieCandidates } from "./candidates.js";

/*
| Production adapter: the only recommendation file that touches Mongoose. The service takes this
| interface, so its tests pass in-memory fakes (no MongoDB).
*/
export const mongoRepos = {
  getWatchlist: async (profileId) => {
    const rows = await Watchlist.find({ profile: profileId, movie: { $ne: null } }).select("movie addedAt") // series rows have no movie (Task 5).lean();
    return rows.map((row) => ({ contentId: String(row.movie), addedAt: row.addedAt }));
  },
  getProgress: async (profileId) => (await getWatchSignals(profileId)).rows,
  getFeedback: async (profileId) => {
    const rows = await listFeedback(mongoFeedbackStore, { profile: profileId, limit: 500 });
    return rows;
  },
  getMoviesByIds: (ids) =>
    Movie.find({ _id: { $in: ids } })
      .select(
        "title description genres cast year language maturityRating rating duration backdrop poster " +
          "isNewRelease isTop10 match views releaseDate createdAt director isPublished",
      )
      .lean(),
  findCandidates: (profile, exclusion, { cap }) => fetchMovieCandidates(Movie, profile, exclusion, { cap }),
  // Search: text match, then the existing escaped-regex fallback. Published + allowed ratings only.
  searchMovies: async (profile, allowed, query, { cap }) => {
    const select =
      "title description longDescription genres cast year language maturityRating rating duration backdrop poster " +
      "isNewRelease isTop10 match views director releaseDate";
    const base = { isPublished: true, maturityRating: { $in: allowed } };
    let found = await Movie.find({ ...base, $text: { $search: query } })
      .select({ score: { $meta: "textScore" }, ...Object.fromEntries(select.split(" ").map((f) => [f, 1])) })
      .sort({ score: { $meta: "textScore" }, _id: 1 })
      .limit(cap)
      .lean();
    if (!found.length) {
      const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      found = await Movie.find({
        ...base,
        $or: ["title", "description", "longDescription", "genres", "cast", "director", "language"].map((f) => ({ [f]: regex })),
      })
        .select(select)
        .sort({ views: -1, _id: 1 })
        .limit(cap)
        .lean();
    }
    return found;
  },
};
