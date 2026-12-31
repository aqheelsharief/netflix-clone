import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import Episode from "../models/Episode.js";
import Session from "../models/Session.js";
import { env } from "../config/env.js";
import { auditService } from "./auditService.js";

export const createAdminHealthService = ({ models = { Movie, Series, Episode, Session }, audit = auditService, now = () => new Date() } = {}) => ({
  async get() {
    const [draftMovies, draftSeries, draftEpisodes, activeSessions] = await Promise.all([
      models.Movie.countDocuments({ isPublished: false }),
      models.Series.countDocuments({ isPublished: false }),
      models.Episode.countDocuments({ isPublished: false }),
      models.Session.countDocuments({ revokedAt: null, expiresAt: { $gt: now() } }),
    ]);
    return {
      draftMovies, draftSeries, draftEpisodes, activeSessions, auditWriteFailures: audit.failureCount(),
      serverTime: now().toISOString(), env: env.isProduction ? "production" : "development",
    };
  },
});
export const adminHealthService = createAdminHealthService();
