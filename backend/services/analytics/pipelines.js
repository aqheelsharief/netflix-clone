// Pure aggregation builders. $match on the indexed date field always comes first. Counts only, no personal data.
const between = (field, r) => ({ [field]: { $gte: r.start, $lt: r.end } });

// "YYYY-MM-DD" of the day (or of the Monday of the week) in the analytics zone.
export const bucketKey = (field, r) => ({
  $dateToString: {
    format: "%Y-%m-%d",
    timezone: r.tz,
    date: r.bucket === "week" ? { $dateTrunc: { date: `$${field}`, unit: "week", startOfWeek: "monday", timezone: r.tz } } : `$${field}`,
  },
});

export const viewingTrend = (r) => [
  { $match: between("at", r) },
  { $group: { _id: bucketKey("at", r), views: { $sum: 1 }, viewers: { $addToSet: "$user" } } },
  { $project: { views: 1, viewers: { $size: "$viewers" } } },
  { $sort: { _id: 1 } },
];

export const activeUsers = (r) => [{ $match: between("at", r) }, { $group: { _id: "$user" } }, { $count: "activeUsers" }];

const topTen = [{ $sort: { views: -1, _id: 1 } }, { $limit: 10 }];
const firstOf = (from, localField, as) => [
  { $lookup: { from, localField, foreignField: "_id", as } },
  { $unwind: { path: `$${as}`, preserveNullAndEmptyArrays: true } }, // deleted content stays in the list
];

export const topMovies = (r) => [
  { $match: { ...between("at", r), contentType: "movie" } },
  { $group: { _id: "$contentId", views: { $sum: 1 } } },
  ...topTen,
  ...firstOf("movies", "_id", "doc"),
  { $project: { views: 1, title: "$doc.title", poster: "$doc.poster" } },
];

export const topSeries = (r) => [
  { $match: { ...between("at", r), contentType: "episode" } },
  { $group: { _id: "$contentId", views: { $sum: 1 } } },
  ...firstOf("episodes", "_id", "episode"),
  { $group: { _id: "$episode.series", views: { $sum: "$views" } } },
  ...topTen,
  ...firstOf("series", "_id", "doc"),
  { $project: { views: 1, title: "$doc.title", poster: "$doc.poster" } },
];

export const topEpisodes = (r) => [
  { $match: { ...between("at", r), contentType: "episode" } },
  { $group: { _id: "$contentId", views: { $sum: 1 } } },
  ...topTen,
  ...firstOf("episodes", "_id", "doc"),
  ...firstOf("series", "doc.series", "show"),
  { $project: { views: 1, title: "$doc.title", seasonNumber: "$doc.seasonNumber", episodeNumber: "$doc.episodeNumber", series: "$show.title" } },
];

export const watchlistAdds = (r) => [
  { $match: between("addedAt", r) },
  { $group: { _id: bucketKey("addedAt", r), adds: { $sum: 1 } } },
  { $sort: { _id: 1 } },
];

export const signups = (r) => [
  { $match: between("createdAt", r) },
  { $group: { _id: bucketKey("createdAt", r), signups: { $sum: 1 } } },
  { $sort: { _id: 1 } },
];

// Current state, not a date range.
export const subscriptionMix = () => [
  { $match: { status: { $in: ["active", "past_due"] } } },
  { $group: { _id: { planCode: "$planCode", status: "$status" }, count: { $sum: 1 } } },
  { $sort: { _id: 1 } },
];

// Money is summed in integer paise, net of refunds. A refunded payment still has a capture date.
const paid = (r) => ({ $match: { ...between("capturedAt", r), status: { $in: ["captured", "refunded"] } } });
const net = { $subtract: ["$amountPaise", { $ifNull: ["$refundedPaise", 0] }] };

export const revenueSeries = (r) => [paid(r), { $group: { _id: bucketKey("capturedAt", r), amountPaise: { $sum: net }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }];
export const revenueByPlan = (r) => [paid(r), { $group: { _id: "$planCode", amountPaise: { $sum: net }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }];

export const failedPayments = (r) => [
  { $match: { ...between("createdAt", r), status: "failed" } },
  { $group: { _id: bucketKey("createdAt", r), count: { $sum: 1 } } },
  { $sort: { _id: 1 } },
];

export const loginOutcomes = (r) => [
  { $match: between("at", r) },
  { $group: { _id: { day: bucketKey("at", r), success: "$success" }, count: { $sum: 1 } } },
  { $sort: { "_id.day": 1 } },
];
