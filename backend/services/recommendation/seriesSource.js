import { visibleSeriesIds, seriesViewerFilter } from "../visibilityService.js";

/*
| Series as recommendation titles. A Series doc is mapped to the Movie shape so tasteProfile, scoring and
| the Groq ranker treat both the same way. ObjectIds are unique across collections, so ids never collide.
| `models` = { Series, Season, Episode }, passed in so tests use fakes.
*/
export const asTitle = (series, { visible = true } = {}) => ({
  ...series,
  contentType: "series",
  year: series.releaseYear,
  rating: series.maturityRating,
  releaseDate: series.publishedAt,
  // A series with nothing watchable is treated as unpublished.
  isPublished: series.isPublished === true && visible,
});

export const fetchSeriesCandidates = async (models, profile, exclusion = new Set(), { cap = 300, now = new Date() } = {}) => {
  const excluded = new Set([...exclusion].map((key) => key.slice(key.indexOf(":") + 1)));
  const ids = (await visibleSeriesIds(models, now)).filter((id) => !excluded.has(id));
  if (!ids.length) return [];
  const rows = await models.Series.find({ ...seriesViewerFilter(profile), _id: { $in: ids } })
    .sort({ views: -1, _id: 1 })
    .limit(cap)
    .lean();
  return rows.map((row) => asTitle(row));
};

export const fetchSeriesByIds = async (models, ids, { now = new Date() } = {}) => {
  const rows = await models.Series.find({ _id: { $in: ids } }).lean();
  if (!rows.length) return [];
  const visible = new Set(await visibleSeriesIds(models, now));
  return rows.map((row) => asTitle(row, { visible: visible.has(String(row._id)) }));
};

// One list, most viewed first, capped: the same rule the movie query uses on its own.
export const mergeByViews = (movies, series, cap) =>
  [...movies, ...series]
    .sort((a, b) => (b.views ?? 0) - (a.views ?? 0) || String(a._id).localeCompare(String(b._id)))
    .slice(0, cap);
