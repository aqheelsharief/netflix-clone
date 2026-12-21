import { allowedRatings } from "../../utils/maturity.js";

/*
| Candidate generation. Keys are (contentType, id) pairs, never a bare id, so series can join in
| Task 5 without changing the callers (doc 2, section 7). Series candidates live in seriesSource.js.
*/
export const contentKey = (contentType, id) => `${contentType}:${id}`;

// Everything a profile must never be recommended again (decisions 4, 7, 8). Pure.
// Each argument is a list of ids (strings or ObjectIds) of MOVIES. In-progress rows count even when
// the user removed them from Continue Watching (hidden), because they were started.
export const buildExclusionSet = ({
  watchlistIds = [],
  completedIds = [],
  inProgressIds = [],
  notInterestedIds = [],
  watchedIds = [],
} = {}) => {
  const set = new Set();
  for (const list of [watchlistIds, completedIds, inProgressIds, notInterestedIds, watchedIds]) {
    for (const id of list) set.add(contentKey("movie", String(id)));
  }
  return set;
};

// Only the fields recommendations need. Never videoUrl.
const CANDIDATE_FIELDS =
  "title description genres cast year language maturityRating rating duration backdrop poster " +
  "isNewRelease isTop10 match views releaseDate createdAt director";

/*
| ONE query. Kids safety layer 1: the `$in` list comes from allowedRatings(profile), never from
| isKids alone, so a 13+ profile can no longer be shown 18+ titles. Sorting by views BEFORE the cap
| keeps the best-known titles when the catalog is bigger than the cap.
*/
export const fetchMovieCandidates = (MovieModel, profile, exclusion = new Set(), { cap = 300 } = {}) => {
  const excludedIds = [...exclusion].filter((key) => key.startsWith("movie:")).map((key) => key.slice("movie:".length));
  return MovieModel.find({
    isPublished: true,
    maturityRating: { $in: allowedRatings(profile) },
    _id: { $nin: excludedIds },
  })
    .select(CANDIDATE_FIELDS)
    .sort({ views: -1, _id: 1 })
    .limit(cap)
    .lean();
};

// Source registry: adding series later means adding one entry here.
export const candidateSources = { movie: fetchMovieCandidates };
export const fetchCandidates = fetchMovieCandidates;
