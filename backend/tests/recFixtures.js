// Shared fixtures for the recommendation tests. Not a test file (name does not end in .test.js).
import { allowedRatings } from "../utils/maturity.js";

export const hex = (n) => `a${String(n).padStart(23, "0")}`;
const GENRES = [["Action", "Thriller"], ["Comedy"], ["Drama", "Romance"], ["Sci-Fi", "Action"], ["Animation", "Family"], ["Horror"]];
const RATINGS = ["All", "7+", "13+", "16+", "18+"];

// 30 published titles: ratings cycle, genres cycle, views fall with the index. Plus:
//   id 100 = no maturityRating (unrated), id 101 = unpublished, id 102 = 18+ thriller "Night Blade"
export const makeCatalog = () => {
  const catalog = [];
  for (let n = 1; n <= 30; n++) {
    catalog.push({
      _id: hex(n),
      title: `Movie ${n}`,
      description: `Description ${n}`,
      genres: GENRES[n % GENRES.length],
      cast: [`Actor ${n % 5}`, `Actor ${(n + 1) % 5}`],
      year: 2000 + n,
      language: n % 3 === 0 ? "Hindi" : "English",
      maturityRating: RATINGS[n % RATINGS.length],
      rating: "TV-14",
      duration: "2h",
      backdrop: `b${n}.jpg`,
      poster: `p${n}.jpg`,
      isNewRelease: n % 7 === 0,
      isTop10: n % 9 === 0,
      match: 50 + n,
      views: 1000 - n * 10,
      isPublished: true,
      videoUrl: `/videos/secret-${n}.mp4`, // must never reach a response
    });
  }
  catalog.push({ ...catalog[0], _id: hex(100), title: "Unrated Thing", maturityRating: undefined });
  catalog.push({ ...catalog[1], _id: hex(101), title: "Hidden Draft", isPublished: false, maturityRating: "All" });
  catalog.push({ ...catalog[2], _id: hex(102), title: "Night Blade", maturityRating: "18+", genres: ["Action", "Thriller"], views: 5000 });
  return catalog;
};

export const KIDS = { _id: hex(901), name: "Kid", isKids: true, maturityLevel: "7+", language: "English" };
export const TEEN = { _id: hex(902), name: "Teen", isKids: false, maturityLevel: "13+", language: "English" };
export const ADULT = { _id: hex(903), name: "Adult", isKids: false, maturityLevel: "All", language: "English" };

// In-memory repos with the same interface as services/recommendation/repos.js.
export const makeRepos = ({ catalog = makeCatalog(), watchlist = [], progress = [], feedback = [] } = {}) => {
  const calls = { findCandidates: 0, getMoviesByIds: 0 };
  const state = { catalog, watchlist, progress, feedback };
  const repos = {
    calls,
    state,
    getWatchlist: async () => state.watchlist,
    getProgress: async () => state.progress,
    getFeedback: async () => state.feedback,
    getMoviesByIds: async (ids) => {
      calls.getMoviesByIds++;
      return state.catalog.filter((m) => ids.map(String).includes(String(m._id)));
    },
    findCandidates: async (profile, exclusion, { cap }) => {
      calls.findCandidates++;
      const allowed = allowedRatings(profile);
      return state.catalog
        .filter((m) => m.isPublished && allowed.includes(m.maturityRating) && !exclusion.has(`movie:${m._id}`))
        .sort((a, b) => b.views - a.views || (a._id < b._id ? -1 : 1))
        .slice(0, cap);
    },
    searchMovies: async (profile, allowed, query, { cap }) =>
      state.catalog
        .filter((m) => m.isPublished && allowed.includes(m.maturityRating))
        .filter((m) => `${m.title} ${m.genres.join(" ")}`.toLowerCase().includes(query.toLowerCase()))
        .sort((a, b) => b.views - a.views)
        .slice(0, cap),
  };
  return repos;
};

export const silentLogger = { info() {}, warn() {}, error() {} };
export const captureLogger = () => {
  const lines = [];
  return { lines, info: (l) => lines.push(l), warn: (l) => lines.push(l), error: (l) => lines.push(l) };
};

export const testConfig = (over = {}) => ({
  weights: { ai: 0.35, sim: 0.3, pop: 0.15, fb: 0.2 },
  aiCandidates: 40,
  candidateCap: 300,
  resultCap: 100,
  cacheTtlMs: 600_000,
  cacheMax: 100,
  aiTtlMs: 1_800_000,
  halfLifeDays: 30,
  groq: { model: "openai/gpt-oss-120b", timeoutMs: 8000, cooldownMs: 300_000 },
  ...over,
});

// History that makes a profile NOT cold-start: 2 completed titles (2 x 3.0 = 6 >= 3.0).
export const warmProgress = (now = new Date()) => [
  { contentId: hex(1), status: "completed", percent: 100, lastPlayedAt: new Date(now - 86_400_000) },
  { contentId: hex(4), status: "completed", percent: 100, lastPlayedAt: new Date(now - 2 * 86_400_000) },
];

export const fakeRanker = (impl) => {
  const calls = { home: 0, search: 0 };
  return {
    calls,
    rankHome: async (args) => {
      calls.home++;
      return impl?.home ? impl.home(args) : null;
    },
    rankSearch: async (args) => {
      calls.search++;
      return impl?.search ? impl.search(args) : null;
    },
    forget() {},
  };
};
