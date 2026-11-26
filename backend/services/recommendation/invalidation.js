// One place that maps "something changed" to "forget the cached recommendations".
//
// Rules: call it AFTER the database write succeeded; an invalidation error is logged and swallowed,
// it must never turn a successful request into a 500.
//
//   onFeedbackChanged / onWatchlistChanged / onProgressSignalChanged(profileId)  -> cache.invalidate
//   onProfileChanged(profileId)   -> cache.invalidate + aiRanker.forget (language / Kids / maturity changed)
//   onProfileDeleted(profileId)   -> same, plus delete that profile's Feedback rows (best effort)
//   onCatalogChanged()            -> cache.invalidateAll
//   onMovieDeleted(movieId)       -> invalidateAll, plus delete Feedback rows for that title (best effort)
//
// Feedback does NOT clear the AI memo on purpose: F and the exclusions react at once, the AI term
// refreshes on its own TTL.
export const createInvalidation = ({ cache = null, aiRanker = null, feedbackCleanup = null, logger = console } = {}) => {
  const safe = (name, fn) => (...args) => {
    try {
      const result = fn(...args);
      // best-effort async cleanup: swallow its rejection too
      if (result && typeof result.catch === "function") {
        result.catch((error) => logger.error(`[rec] invalidation ${name} failed: ${error?.message}`));
      }
    } catch (error) {
      logger.error(`[rec] invalidation ${name} failed: ${error?.message}`);
    }
  };
  const forProfile = (id) => cache?.invalidate(String(id));
  return {
    onFeedbackChanged: safe("onFeedbackChanged", forProfile),
    onWatchlistChanged: safe("onWatchlistChanged", forProfile),
    onProgressSignalChanged: safe("onProgressSignalChanged", forProfile),
    onProfileChanged: safe("onProfileChanged", (id) => {
      forProfile(id);
      aiRanker?.forget(String(id));
    }),
    onProfileDeleted: safe("onProfileDeleted", (id) => {
      forProfile(id);
      aiRanker?.forget(String(id));
      return feedbackCleanup?.deleteForProfile(String(id));
    }),
    onCatalogChanged: safe("onCatalogChanged", () => cache?.invalidateAll()),
    onMovieDeleted: safe("onMovieDeleted", (movieId) => {
      cache?.invalidateAll();
      return feedbackCleanup?.deleteForMovie(String(movieId));
    }),
  };
};
