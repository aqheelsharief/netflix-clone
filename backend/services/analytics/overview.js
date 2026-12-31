// The stat cards. One failing part blanks its own card instead of the whole row.
import User from "../../models/User.js";
import Payment from "../../models/Payment.js";
import { env } from "../../config/env.js";
import { analyticsService } from "./analyticsService.js";

const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);

export const createOverview = ({ analytics = analyticsService, payments = Payment, mode = () => env.PAYMENT_MODE, log = console } = {}) => async (range) => {
  const parts = {
    base: () => analytics.getSummary(range),
    watchlist: () => analytics.getWatchlistAdds(range),
    subscriptions: () => analytics.getSubscriptionMix(range),
    revenue: () => analytics.getRevenue(range),
    failedPayments: () => analytics.getFailedPayments(range),
  };
  const names = Object.keys(parts);
  const settled = await Promise.allSettled(names.map((name) => parts[name]()));
  const got = {};
  const errors = [];
  settled.forEach((result, i) => {
    if (result.status === "fulfilled") got[names[i]] = result.value.data;
    else {
      errors.push(names[i]);
      log.error(`[analytics] ${names[i]} failed: ${result.reason?.message}`);
    }
  });
  const status = (name) => got.subscriptions.byStatus.find((s) => s.status === name)?.count ?? 0;
  const base = got.base;
  return {
    users: base ? { total: base.totalUsers, newInRange: base.newUsers, activeInRange: base.activeUsers, activeNow: base.activeNow } : null,
    views: base ? { total: base.views, perDayAvg: Math.round((base.views / Math.max(range.days, 1)) * 10) / 10 } : null,
    watchlistAdds: got.watchlist?.total ?? null,
    subscriptions: got.subscriptions ? { active: status("active"), pastDue: status("past_due") } : null,
    revenue: got.revenue ? { total: got.revenue.totalPaise, currency: got.revenue.currency, includesSimulated: mode() === "simulated" } : null,
    failedPayments: got.failedPayments ? { total: got.failedPayments.total } : null,
    ...(errors.length ? { errors } : {}),
  };
};
export const getOverview = createOverview();
