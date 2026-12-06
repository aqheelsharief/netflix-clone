// Who may watch what. Pure functions, no DB.
//
// A TITLE rating says how old you must be:  All = everyone, then 7+, 13+, 16+, 18+.
// A PROFILE level says the most mature title it may see:
//     "All" means NO limit (the main profile default), "7+" means up to 7+, and so on.
// Kids profiles are capped at 7+ no matter what their level says.
// A title with a missing or unknown rating counts as 18+ (safest).

const TITLE_RANK = Object.freeze({ All: 0, "7+": 7, "13+": 13, "16+": 16, "18+": 18 });
const UNRESTRICTED = 18;
const KIDS_CAP = 7;

export const titleRank = (maturityRating) =>
  Object.hasOwn(TITLE_RANK, maturityRating) ? TITLE_RANK[maturityRating] : UNRESTRICTED;

export const profileCap = (profile) => {
  const level = profile?.maturityLevel;
  const cap = level === undefined || level === "All" || !Object.hasOwn(TITLE_RANK, level)
    ? UNRESTRICTED
    : TITLE_RANK[level];
  return profile?.isKids ? Math.min(cap, KIDS_CAP) : cap;
};

export const canProfileWatch = (profile, maturityRating) =>
  titleRank(maturityRating) <= profileCap(profile);

const RATINGS = Object.freeze(["All", "7+", "13+", "16+", "18+"]);

// Ratings a profile may see, e.g. Kids -> ["All","7+"], level "All" (no limit) -> all five.
// Used for Mongo `$in` filters; canProfileWatch above is the per-title check. They always agree.
export const allowedRatings = (profile) => RATINGS.filter((rating) => titleRank(rating) <= profileCap(profile));

// ---- Task 5 additions (additive; nothing above changed) ----

// The highest rank this profile may watch (7 for Kids, 18 = no limit). Same number profileCap returns.
export const ceilingRank = (profile) => profileCap(profile);

// Mongo filter for Movie/Series queries: {} when the profile has no limit, otherwise
// { maturityRating: { $in: [...] } }. Spread it into the query: { isPublished: true, ...maturityFilter(p) }.
export const maturityFilter = (profile) =>
  ceilingRank(profile) >= UNRESTRICTED ? {} : { maturityRating: { $in: allowedRatings(profile) } };
