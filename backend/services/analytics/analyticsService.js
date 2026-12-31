// Runs the pipelines, fills empty days, caches for a minute.
import User from "../../models/User.js";
import Session from "../../models/Session.js";
import ViewEvent from "../../models/ViewEvent.js";
import Watchlist from "../../models/Watchlist.js";
import Subscription from "../../models/Subscription.js";
import Payment from "../../models/Payment.js";
import LoginAttempt from "../../models/LoginAttempt.js";
import { ADMIN_LIMITS } from "../../config/constants.js";
import { addDays } from "../../utils/dateRange.js";
import { paymentAdminView, loginActivityView } from "../../utils/serializers/admin.js";
import * as p from "./pipelines.js";
import { createTtlCache } from "./cache.js";

const ACTIVE_NOW_MS = 15 * 60 * 1000;

// Every bucket in the range, so charts have a continuous axis.
export const bucketKeys = ({ from, to, bucket }) => {
  const keys = [];
  let key = bucket === "week" ? addDays(from, -((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7)) : from;
  for (; key <= to; key = addDays(key, bucket === "week" ? 7 : 1)) keys.push(key);
  return keys;
};

export const fillSeries = (rows, range, fields) => {
  const byKey = new Map(rows.map((r) => [r._id, r]));
  return bucketKeys(range).map((date) => ({ date, ...Object.fromEntries(fields.map((f) => [f, byKey.get(date)?.[f] ?? 0])) }));
};

const sum = (rows, field) => rows.reduce((total, r) => total + (r[field] ?? 0), 0);
const named = (rows) => rows.map((r) => ({ id: String(r._id), title: r.title ?? "(deleted)", poster: r.poster ?? null, views: r.views }));

export const createAnalyticsService = ({
  models = { User, Session, ViewEvent, Watchlist, Subscription, Payment, LoginAttempt },
  cache = createTtlCache({ ttlMs: ADMIN_LIMITS.ANALYTICS_CACHE_SEC * 1000, maxEntries: ADMIN_LIMITS.ANALYTICS_CACHE_ENTRIES }),
  now = () => new Date(),
} = {}) => {
  const agg = (model, pipeline) => model.aggregate(pipeline).allowDiskUse(true);

  const wrap = (metric, load) => async (range) => {
    const key = `${metric}|${range.start.toISOString()}|${range.end.toISOString()}|${range.tz}`;
    const { value, cached, at } = await cache.get(key, () => load(range));
    return { range: { from: range.from, to: range.to, bucket: range.bucket, tz: range.tz }, generatedAt: new Date(at).toISOString(), cached, data: value };
  };

  return {
    getSummary: wrap("summary", async (r) => {
      const at = now();
      const [totalUsers, newUsers, active, activeNow, views] = await Promise.all([
        models.User.countDocuments({}),
        models.User.countDocuments({ createdAt: { $gte: r.start, $lt: r.end } }),
        agg(models.ViewEvent, p.activeUsers(r)),
        models.Session.countDocuments({ revokedAt: null, expiresAt: { $gt: at }, lastActiveAt: { $gte: new Date(at.getTime() - ACTIVE_NOW_MS) } }),
        models.ViewEvent.countDocuments({ at: { $gte: r.start, $lt: r.end } }),
      ]);
      return { totalUsers, newUsers, activeUsers: active[0]?.activeUsers ?? 0, activeNow, views };
    }),
    getSignups: wrap("signups", async (r) => fillSeries(await agg(models.User, p.signups(r)), r, ["signups"])),
    getViewingTrend: wrap("trend", async (r) => fillSeries(await agg(models.ViewEvent, p.viewingTrend(r)), r, ["views", "viewers"])),
    getTopMovies: wrap("topMovies", async (r) => named(await agg(models.ViewEvent, p.topMovies(r)))),
    getTopSeries: wrap("topSeries", async (r) => named(await agg(models.ViewEvent, p.topSeries(r)))),
    getTopEpisodes: wrap("topEpisodes", async (r) =>
      (await agg(models.ViewEvent, p.topEpisodes(r))).map((row) => ({
        id: String(row._id),
        label: row.title ? `S${String(row.seasonNumber).padStart(2, "0")}E${String(row.episodeNumber).padStart(2, "0")} ${row.title}` : "(deleted)",
        series: row.series ?? "(deleted)",
        views: row.views,
      }))),
    getWatchlistAdds: wrap("watchlist", async (r) => {
      const series = fillSeries(await agg(models.Watchlist, p.watchlistAdds(r)), r, ["adds"]);
      return { total: sum(series, "adds"), series };
    }),
    getSubscriptionMix: wrap("subscriptions", async () => {
      const rows = await agg(models.Subscription, p.subscriptionMix());
      const group = (key) => Object.entries(rows.reduce((acc, row) => ({ ...acc, [row._id[key]]: (acc[row._id[key]] ?? 0) + row.count }), {}))
        .map(([name, count]) => ({ [key]: name, count }));
      return { total: sum(rows, "count"), byPlan: group("planCode"), byStatus: group("status") };
    }),
    getRevenue: wrap("revenue", async (r) => {
      const [rows, byPlan] = await Promise.all([agg(models.Payment, p.revenueSeries(r)), agg(models.Payment, p.revenueByPlan(r))]);
      const series = fillSeries(rows, r, ["amountPaise", "count"]);
      return { currency: "INR", totalPaise: sum(series, "amountPaise"), series, byPlan: byPlan.map((b) => ({ planCode: b._id, amountPaise: b.amountPaise, count: b.count })) };
    }),
    getFailedPayments: wrap("failed", async (r) => {
      const [rows, recent] = await Promise.all([
        agg(models.Payment, p.failedPayments(r)),
        models.Payment.find({ status: "failed", createdAt: { $gte: r.start, $lt: r.end } }).sort({ createdAt: -1 }).limit(10).lean(),
      ]);
      const series = fillSeries(rows, r, ["count"]);
      return { total: sum(series, "count"), series, recent: recent.map(paymentAdminView) };
    }),
    getLoginActivity: wrap("logins", async (r) => {
      const [rows, recent] = await Promise.all([
        agg(models.LoginAttempt, p.loginOutcomes(r)),
        models.LoginAttempt.find({ at: { $gte: r.start, $lt: r.end } }).sort({ at: -1 }).limit(20).lean(),
      ]);
      const flat = (success) => rows.filter((x) => x._id.success === success).map((x) => ({ _id: x._id.day, count: x.count }));
      const ok = fillSeries(flat(true), r, ["count"]);
      const failed = fillSeries(flat(false), r, ["count"]);
      return {
        counts: { success: sum(ok, "count"), failed: sum(failed, "count") },
        series: ok.map((d, i) => ({ date: d.date, success: d.count, failed: failed[i].count })),
        recent: recent.map((row) => loginActivityView(row)), // no emails here: this result is shared by the cache
      };
    }),
  };
};

export const analyticsService = createAnalyticsService();
