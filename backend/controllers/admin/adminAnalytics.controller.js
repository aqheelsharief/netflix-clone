// Parse the range, call one metric, give it the shape the charts read.
import { analyticsService } from "../../services/analytics/analyticsService.js";
import { getOverview } from "../../services/analytics/overview.js";
import { parseDateRange } from "../../utils/dateRange.js";
import { env } from "../../config/env.js";

export const createAnalyticsController = ({
  analytics = analyticsService, overview = getOverview, parse = parseDateRange, mode = () => env.PAYMENT_MODE,
} = {}) => {
  const rangeView = (r) => ({ start: r.start.toISOString(), end: r.end.toISOString(), days: r.days, tz: r.tz });

  const metric = (name, shape) => async (req, res) => {
    const range = parse(req.query);
    const result = await analytics[name](range);
    res.json({
      success: true, range: rangeView(range), generatedAt: result.generatedAt, cached: result.cached, data: shape(result.data, range),
    });
  };
  const series = (rows, range) => ({ bucket: range.bucket, series: rows });
  const top = (rows) => ({ items: rows });

  return {
    async getSummary(req, res) {
      const range = parse(req.query);
      const data = await overview(range);
      res.json({ success: true, range: rangeView(range), generatedAt: new Date().toISOString(), cached: false, data });
    },
    getSignups: metric("getSignups", series),
    getViewingTrend: metric("getViewingTrend", series),
    getTopMovies: metric("getTopMovies", top),
    getTopSeries: metric("getTopSeries", top),
    getTopEpisodes: metric("getTopEpisodes", top),
    getWatchlistAdds: metric("getWatchlistAdds", (d, r) => ({ bucket: r.bucket, ...d })),
    getSubscriptionMix: metric("getSubscriptionMix", (d) => ({
      total: d.total,
      byPlan: d.byPlan.map((p) => ({ plan: p.planCode, count: p.count })),
      byStatus: d.byStatus,
    })),
    getRevenue: metric("getRevenue", (d, r) => ({
      bucket: r.bucket, total: d.totalPaise, currency: d.currency, includesSimulated: mode() === "simulated",
      series: d.series.map((s) => ({ date: s.date, amount: s.amountPaise, count: s.count })),
      byPlan: d.byPlan.map((p) => ({ plan: p.planCode, amount: p.amountPaise, count: p.count })),
    })),
    getFailedPayments: metric("getFailedPayments", (d, r) => ({ bucket: r.bucket, ...d })),
    getLoginAnalytics: metric("getLoginActivity", (d, r) => ({ bucket: r.bucket, ...d })),
  };
};
