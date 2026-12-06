import { defaultModels, deleteSeason as cascadeDeleteSeason } from "../services/seriesCleanupService.js";
import { listVisibleEpisodes } from "../services/visibilityService.js";
import { getProgressMap } from "../services/progressService.js";
import {
  seasonCounts, assertCanPublishSeason, assertSeasonNumberFree, pick, SEASON_FIELDS, logAdmin,
} from "../services/adminCatalogService.js";
import { toEpisodeCard, toAdminEpisode, toAdminSeason, toSeasonSummary } from "../utils/serializers/index.js";
import { parsePagination } from "../utils/parse.js";

export const createSeasonController = ({ models = defaultModels, now = () => new Date() } = {}) => {
  const adminShape = async (season) => toAdminSeason(season, (await seasonCounts(models, [season._id])).get(String(season._id)));

  // V5: published episodes of one season (the loader already answered 404 / 403), progress for THIS profile only, one query
  const listSeasonEpisodes = async (req, res) => {
    const { page, limit } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 100 });
    const { episodes, pagination } = await listVisibleEpisodes(models, req.season, { page, limit, now: now() });
    const progress = await getProgressMap(models, req.profile._id, episodes.map((episode) => episode._id));
    const items = episodes.map((episode) => {
      const row = progress.get(String(episode._id));
      return toEpisodeCard(episode, row ? { positionSec: row.positionSec, percent: row.percent, completed: row.completed } : null);
    });
    res.json({ success: true, season: toSeasonSummary({ ...req.season, episodeCount: pagination.total }), items, pagination });
  };

  // A7: series comes from the loader, never from the body. Created as a draft.
  const createSeason = async (req, res) => {
    await assertSeasonNumberFree(req.series._id, req.body.seasonNumber, models);
    const season = await models.Season.create({
      ...pick(req.body, SEASON_FIELDS),
      seasonNumber: req.body.seasonNumber,
      series: req.series._id,
      isPublished: false,
    });
    logAdmin("create-season", req, season._id);
    res.status(201).json({ success: true, season: await adminShape(season) });
  };

  // A8: every episode of the season, drafts included
  const adminListEpisodes = async (req, res) => {
    const episodes = await models.Episode.find({ season: req.season._id }).sort({ episodeNumber: 1 }).lean();
    res.json({ success: true, items: episodes.map(toAdminEpisode) });
  };

  // A9: seasonNumber, series and isPublished are not editable here
  const updateSeason = async (req, res) => {
    req.season.set(pick(req.body, SEASON_FIELDS));
    await req.season.save();
    logAdmin("update-season", req, req.season._id);
    res.json({ success: true, season: await adminShape(req.season) });
  };

  // A10: the parent series does not have to be published (admins build bottom-up). Idempotent.
  const setSeasonPublished = async (req, res) => {
    const season = req.season;
    const want = req.body.isPublished;
    const warnings = [];
    if (season.isPublished !== want) {
      if (want) await assertCanPublishSeason(season, models);
      season.isPublished = want;
      await season.save();
      logAdmin(want ? "publish-season" : "unpublish-season", req, season._id);
    }
    if (!want && req.series.isPublished) {
      const others = await models.Season.countDocuments({ series: req.series._id, isPublished: true, _id: { $ne: season._id } });
      if (!others) warnings.push("series has no published season"); // we warn, we never auto-unpublish the series
    }
    res.json({ success: true, season: await adminShape(season), ...(warnings.length ? { warnings } : {}) });
  };

  // A11
  const deleteSeason = async (req, res) => {
    const result = await cascadeDeleteSeason(req.season, { cascade: req.query.cascade === "true", models });
    logAdmin("delete-season", req, req.season._id);
    res.json({ success: true, ...result });
  };

  return { listSeasonEpisodes, createSeason, adminListEpisodes, updateSeason, setSeasonPublished, deleteSeason };
};

export const { listSeasonEpisodes, createSeason, adminListEpisodes, updateSeason, setSeasonPublished, deleteSeason } = createSeasonController();
