import { getGroq } from "../../config/groq.js";
import { recConfig } from "../../config/recommendation.js";
import { createAiRanker } from "./aiRanker.js";
import { createSnapshotCache } from "./snapshotCache.js";
import { createRecommendationService } from "./recommendationService.js";
import { createInvalidation } from "./invalidation.js";
import { mongoRepos } from "./repos.js";
import Feedback from "../../models/Feedback.js";

/*
| The real wiring. Controllers import ONLY from here. The cache is per Node process: with several
| instances each has its own cache and invalidation only reaches its own process.
*/
const config = recConfig();

export const cache = createSnapshotCache({ ttlMs: config.cacheTtlMs, maxEntries: config.cacheMax });
export const aiRanker = createAiRanker({ getClient: getGroq, config });
export const recommendationService = createRecommendationService({ repos: mongoRepos, aiRanker, cache, config });
export const invalidation = createInvalidation({
  cache,
  aiRanker,
  feedbackCleanup: {
    deleteForProfile: (profile) => Feedback.deleteMany({ profile }),
    deleteForMovie: (contentId) => Feedback.deleteMany({ contentType: "movie", contentId }),
  },
});
export { config as recommendationConfig };
