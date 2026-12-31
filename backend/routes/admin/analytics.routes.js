import express from "express";
import validate from "../../middleware/validate.js";
import * as s from "../../validators/admin.schema.js";

export const analyticsRoutes = ({ c, L, can }) => {
  const router = express.Router();
  const read = [can("analytics:read"), L.analytics, validate(s.rangeQuery, "query")];
  router.get("/summary", ...read, c.getSummary);
  router.get("/signups", ...read, c.getSignups);
  router.get("/viewing-trend", ...read, c.getViewingTrend);
  router.get("/top-movies", ...read, c.getTopMovies);
  router.get("/top-series", ...read, c.getTopSeries);
  router.get("/top-episodes", ...read, c.getTopEpisodes);
  router.get("/watchlist", ...read, c.getWatchlistAdds);
  router.get("/subscriptions", ...read, c.getSubscriptionMix);
  router.get("/revenue", ...read, c.getRevenue);
  router.get("/failed-payments", ...read, c.getFailedPayments);
  router.get("/login-activity", ...read, c.getLoginAnalytics);
  router.get("/views/export.csv", can(["analytics:read", "exports:run"]), L.exports, validate(s.viewsExportQuery, "query"), c.exportViews);
  return router;
};
