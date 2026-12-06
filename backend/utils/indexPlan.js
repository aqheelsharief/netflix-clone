// Pure planning for scripts/migrate-task5.js (no database here, so it is unit-tested).
//
// Task 5 changes the watchlist from "one entry per (profile, movie)" to "movie OR series". The old
// unique index { profile:1, movie:1 } named profile_1_movie_1 is NOT partial, so two series entries
// of one profile (movie = null) would collide on it. It has to be dropped before series are used.
//
// Input: the array returned by collection.indexes().  Output: { drop: [indexName, ...] }.
export const OLD_WATCHLIST_INDEX = "profile_1_movie_1";

export const planIndexChanges = (existingIndexes = []) => {
  const old = existingIndexes.find((index) => index?.name === OLD_WATCHLIST_INDEX);
  const needsDrop = old && !old.partialFilterExpression;
  return { drop: needsDrop ? [OLD_WATCHLIST_INDEX] : [] };
};

export default planIndexChanges;
