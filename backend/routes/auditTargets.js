// What an audit row says about a content write. Used by the movie and series routers.
const body = (res, key) => res.locals.auditBody?.[key];

export const movieTarget = (req, res) => ({
  targetType: "movie",
  targetId: req.params.movieId ?? body(res, "movie")?._id,
  targetLabel: res.locals.auditTarget ?? body(res, "movie")?.title,
});
export const seriesTarget = (req, res) => ({
  targetType: "series",
  targetId: req.params.seriesId ?? body(res, "series")?.id,
  targetLabel: req.series?.title ?? body(res, "series")?.title,
});
// POST /:seriesId/seasons creates a season, so the id comes from the response.
export const seasonTarget = (req, res) => ({
  targetType: "season",
  targetId: req.params.seasonId ?? body(res, "season")?.id,
  targetLabel: `${req.series?.title ?? ""} S${req.season?.seasonNumber ?? body(res, "season")?.seasonNumber ?? "?"}`.trim(),
});
export const episodeTarget = (req, res) => ({
  targetType: "episode",
  targetId: req.params.episodeId ?? body(res, "episode")?.id,
  targetLabel: req.episode?.title ?? body(res, "episode")?.title,
});
