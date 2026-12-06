import { maturityFilter } from "../utils/maturity.js";
import { buildPagination } from "../utils/parse.js";

/*
| Who may SEE a series, season or episode (decision S8). The ONE place that knows the rule, so lists, detail,
| search, recommendations, stream mint and progress can never disagree. Controllers never write their own
| `isPublished: true` filter for series content.
|
| An episode is visible only when the episode AND its season AND its series are published, and the
| episode's and season's releaseDate is empty or not in the future. Hiding is COMPUTED, never stored
| (S9): unpublishing a series does not touch its seasons' or episodes' own flags.
|
| Every function that reads takes its models as an argument ({ Series, Season, Episode }), so tests pass fakes.
| Maturity is NOT checked here: callers do it, so they can answer 403 instead of 404 (doc 2, "access order").
*/

// Season / Episode filter. `releaseDate: null` also matches a missing field.
export const releasedFilter = (now = new Date()) => ({
  isPublished: true,
  $or: [{ releaseDate: null }, { releaseDate: { $lte: now } }],
});

// The only way a viewer query for Series may be written.
export const seriesViewerFilter = (profile) => ({ isPublished: true, ...maturityFilter(profile) });

const released = (doc, now) => {
  if (!doc || doc.isPublished !== true) return false;
  if (doc.releaseDate === null || doc.releaseDate === undefined) return true;
  return new Date(doc.releaseDate).getTime() <= now.getTime();
};

// Pure. True only when the whole chain is visible and the documents belong together.
export const isVisible = (episode, season, series, now = new Date()) => {
  if (!episode || !season || !series) return false;
  if (series.isPublished !== true) return false;
  if (String(episode.season) !== String(season._id)) return false;
  if (String(episode.series) !== String(series._id) || String(season.series) !== String(series._id)) return false;
  return released(season, now) && released(episode, now);
};

// Plain `.lean()` reads. `findById` of a malformed id would throw a CastError, so callers validate ids first.
export const loadVisibleEpisode = async ({ Series, Season, Episode }, episodeId, now = new Date()) => {
  const episode = await Episode.findById(episodeId).lean();
  if (!episode) return null;
  const [season, series] = await Promise.all([
    Season.findById(episode.season).lean(),
    Series.findById(episode.series).lean(),
  ]);
  return isVisible(episode, season, series, now) ? { episode, season, series } : null;
};

export const loadVisibleSeries = async ({ Series }, seriesId) => {
  const series = await Series.findById(seriesId).lean();
  return series && series.isPublished === true ? series : null;
};

// Pure: put episodeCount on each season and drop seasons with no visible episode. `counts` = [{ _id: seasonId, n }].
export const attachEpisodeCounts = (seasons, counts) => {
  const byId = new Map(counts.map((row) => [String(row._id), row.n]));
  return seasons
    .map((season) => ({ ...season, episodeCount: byId.get(String(season._id)) ?? 0 }))
    .filter((season) => season.episodeCount > 0);
};

// Published, released seasons in order, each with the number of released episodes (ONE aggregate, nothing stored).
export const listVisibleSeasons = async ({ Season, Episode }, seriesId, now = new Date()) => {
  const seasons = await Season.find({ series: seriesId, ...releasedFilter(now) }).sort({ seasonNumber: 1 }).lean();
  if (!seasons.length) return [];
  const counts = await Episode.aggregate([
    { $match: { series: seasons[0].series, season: { $in: seasons.map((season) => season._id) }, ...releasedFilter(now) } },
    { $group: { _id: "$season", n: { $sum: 1 } } },
  ]);
  return attachEpisodeCounts(seasons, counts);
};

// One page of a season's released episodes, ordered by episode number.
export const listVisibleEpisodes = async ({ Episode }, season, { page = 1, limit = 50, now = new Date() } = {}) => {
  const filter = { season: season._id, ...releasedFilter(now) };
  const [episodes, total] = await Promise.all([
    Episode.find(filter)
      .select("-videoUrl") // the file path never goes to browsers; playback uses a signed stream URL
      .sort({ episodeNumber: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Episode.countDocuments(filter),
  ]);
  return { episodes, pagination: buildPagination(page, limit, total) };
};

// Ids of series a viewer can currently see anything in: published, with a released season holding a released episode.
// (Maturity is applied by the caller's query.) Two small id-only reads; fine at this catalog size.
export const visibleSeriesIds = async ({ Season, Episode }, now = new Date()) => {
  const seasons = await Season.find(releasedFilter(now)).select("_id").lean();
  if (!seasons.length) return [];
  const episodes = await Episode.find({ season: { $in: seasons.map((season) => season._id) }, ...releasedFilter(now) }).select("series").lean();
  return [...new Set(episodes.map((episode) => String(episode.series)))];
};
