import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import HttpError from "../utils/HttpError.js";
import { canProfileWatch } from "../utils/maturity.js";
import {
  loadVisibleSeries as findVisibleSeries,
  loadVisibleEpisode as findVisibleEpisode,
  releasedFilter,
} from "../services/visibilityService.js";

/*
| Loaders: fill a request field and end in next() (decisions S8, S13).
|
| VIEWER loaders need req.profile (withOwnedProfile runs first) and apply, IN THIS ORDER:
|   1. visibility  (hidden / unpublished / not released / parent hidden)  -> 404 NOT_FOUND
|   2. maturity    (above the profile's ceiling)                          -> 403 CONTENT_RESTRICTED
| Both live here so no controller can forget the Kids check, and a hidden title stays a 404 for everybody.
| They return plain (lean) objects.
|
| ADMIN loaders skip visibility and maturity. They answer 404 only when the document or one of its parents is
| missing (an orphan, e.g. an episode whose season was deleted by hand, is a 404, never a crash). They return
| real Mongoose documents because the controllers change them with doc.save() (validators and hooks must run).
*/
export const createSeriesLoaders = ({ models = { Series, Season, Episode }, now = () => new Date() } = {}) => {
  const notFound = (what) => new HttpError(404, `${what} not found`, "NOT_FOUND");
  const needProfile = (req) => {
    if (!req.profile) throw new Error("withOwnedProfile must run before a viewer loader");
  };
  const assertAllowed = (req, series) => {
    if (!canProfileWatch(req.profile, series.maturityRating)) {
      throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
    }
  };

  // ---------------- viewer ----------------
  const loadVisibleSeries = async (req, res, next) => {
    needProfile(req);
    const series = await findVisibleSeries(models, req.params.seriesId);
    if (!series) throw notFound("Series");
    assertAllowed(req, series);
    req.series = series;
    next();
  };

  // path has :seriesId and :seasonNumber (already parsed to an integer by validateIntParam)
  const loadVisibleSeasonByNumber = async (req, res, next) => {
    needProfile(req);
    const series = await findVisibleSeries(models, req.params.seriesId);
    if (!series) throw notFound("Series");
    assertAllowed(req, series);
    const season = await models.Season.findOne({
      series: series._id,
      seasonNumber: req.params.seasonNumber,
      ...releasedFilter(now()),
    }).lean();
    if (!season) throw notFound("Season");
    req.series = series;
    req.season = season;
    next();
  };

  const loadVisibleEpisode = async (req, res, next) => {
    needProfile(req);
    const chain = await findVisibleEpisode(models, req.params.episodeId, now());
    if (!chain) throw notFound("Episode");
    assertAllowed(req, chain.series); // the SERIES rating governs every episode (S5)
    req.episode = chain.episode;
    req.season = chain.season;
    req.series = chain.series;
    next();
  };

  // ---------------- admin ----------------
  const loadAdminSeries = async (req, res, next) => {
    const series = await models.Series.findById(req.params.seriesId);
    if (!series) throw notFound("Series");
    req.series = series;
    next();
  };

  const loadAdminSeason = async (req, res, next) => {
    const season = await models.Season.findById(req.params.seasonId);
    if (!season) throw notFound("Season");
    const series = await models.Series.findById(season.series);
    if (!series) throw notFound("Series");
    req.season = season;
    req.series = series;
    next();
  };

  const loadAdminEpisode = async (req, res, next) => {
    const episode = await models.Episode.findById(req.params.episodeId);
    if (!episode) throw notFound("Episode");
    const [season, series] = await Promise.all([
      models.Season.findById(episode.season),
      models.Series.findById(episode.series),
    ]);
    if (!season || !series) throw notFound("Episode"); // orphan
    req.episode = episode;
    req.season = season;
    req.series = series;
    next();
  };

  return { loadVisibleSeries, loadVisibleSeasonByNumber, loadVisibleEpisode, loadAdminSeries, loadAdminSeason, loadAdminEpisode };
};

export const {
  loadVisibleSeries,
  loadVisibleSeasonByNumber,
  loadVisibleEpisode,
  loadAdminSeries,
  loadAdminSeason,
  loadAdminEpisode,
} = createSeriesLoaders();
