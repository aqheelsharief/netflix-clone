import Movie from "../../models/Movie.js";
import Watchlist from "../../models/Watchlist.js";
import Series from "../../models/Series.js";
import Season from "../../models/Season.js";
import Episode from "../../models/Episode.js";
import PlaybackProgress from "../../models/PlaybackProgress.js";
import { getWatchSignals, getSeriesWatchSignals } from "../progressService.js";
import { listFeedback, mongoFeedbackStore } from "../feedbackService.js";
import { fetchMovieCandidates } from "./candidates.js";
import { fetchSeriesCandidates, fetchSeriesByIds, mergeByViews } from "./seriesSource.js";

const seriesModels = { Series, Season, Episode };

/*
| Production adapter: the only recommendation file that touches Mongoose. The service takes this
| interface, so its tests pass in-memory fakes (no MongoDB).
*/
export const mongoRepos = {
  getWatchlist: async (profileId) => {
    const rows = await Watchlist.find({ profile: profileId }).select("movie series addedAt").lean();
    return rows
      .filter((row) => row.movie || row.series)
      .map((row) => ({ contentId: String(row.movie ?? row.series), addedAt: row.addedAt }));
  },
  getProgress: async (profileId) => {
    const [movies, series] = await Promise.all([
      getWatchSignals(profileId),
      getSeriesWatchSignals({ PlaybackProgress, Episode }, profileId),
    ]);
    return [...movies.rows, ...series.rows];
  },
  // contentType null = movies and series.
  getFeedback: (profileId) => listFeedback(mongoFeedbackStore, { profile: profileId, contentType: null, limit: 500 }),
  // Movies AND series (the name is kept so the service and its tests stay unchanged).
  getMoviesByIds: async (ids) => {
    const [movies, series] = await Promise.all([
      Movie.find({ _id: { $in: ids } })
        .select(
          "title description genres cast year language maturityRating rating duration backdrop poster " +
            "isNewRelease isTop10 match views releaseDate createdAt director isPublished",
        )
        .lean(),
      fetchSeriesByIds(seriesModels, ids),
    ]);
    return [...movies, ...series];
  },
  findCandidates: async (profile, exclusion, { cap }) => {
    const [movies, series] = await Promise.all([
      fetchMovieCandidates(Movie, profile, exclusion, { cap }),
      fetchSeriesCandidates(seriesModels, profile, exclusion, { cap }),
    ]);
    return mergeByViews(movies, series, cap);
  },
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
