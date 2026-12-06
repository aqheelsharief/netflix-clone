import { defaultModels, deleteSeries as cascadeDeleteSeries } from "../services/seriesCleanupService.js";
import { listVisibleSeasons, visibleSeriesIds, seriesViewerFilter } from "../services/visibilityService.js";
import { getSeriesResume } from "../services/progressService.js";
import {
  seriesCounts, seasonCounts, assertCanPublishSeries, assertSeriesUnique, pick, SERIES_FIELDS, logAdmin,
} from "../services/adminCatalogService.js";
import { toSeriesCard, toSeriesDetail, toAdminSeries, toSeasonSummary, toAdminSeason } from "../utils/serializers/index.js";
import { parsePagination, buildPagination, queryString } from "../utils/parse.js";
import escapeRegex from "../utils/escapeRegex.js";

const SORTS = {
  newest: { publishedAt: -1, _id: -1 },
  title: { title: 1, _id: 1 },
  popular: { views: -1, _id: -1 },
};
const ADMIN_SORTS = { ...SORTS, updated: { updatedAt: -1, _id: -1 } };

export const createSeriesController = ({ models = defaultModels, now = () => new Date() } = {}) => {
  const playTargetOf = (resume) =>
    resume && {
      episodeId: resume.episode.id,
      seasonNumber: resume.episode.seasonNumber,
      episodeNumber: resume.episode.episodeNumber,
      title: resume.episode.title,
      positionSec: resume.positionSec,
    };

  // ------------------------------------------------------------ viewer
  // V1
  const listSeries = async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 50 });
    const q = queryString(req.query.q);
    const genre = queryString(req.query.genre);
    const sort = SORTS[queryString(req.query.sort)] ?? SORTS.newest;

    const ids = await visibleSeriesIds(models, now());
    const filter = { ...seriesViewerFilter(req.profile), _id: { $in: ids } };
    if (q) filter.title = { $regex: escapeRegex(q), $options: "i" };
    if (genre) filter.genres = genre;

    const [rows, total] = await Promise.all([
      models.Series.find(filter).sort(sort).skip(skip).limit(limit).lean(),
      models.Series.countDocuments(filter),
    ]);
    res.json({ success: true, items: rows.map(toSeriesCard), pagination: buildPagination(page, limit, total) });
  };

  // V2: one round trip so the page renders without waterfalls
  const getSeries = async (req, res) => {
    const series = req.series;
    const [seasons, resume, listed] = await Promise.all([
      listVisibleSeasons(models, series._id, now()),
      getSeriesResume(models, req.profile, series._id, now()),
      models.Watchlist.findOne({ profile: req.profile._id, series: series._id }).lean(),
    ]);
    const continuing = resume && resume.hasProgress && !resume.finished ? resume : null; // a finished series is "Play" again, not "Resume"
    res.json({
      success: true,
      series: toSeriesDetail(series, {
        seasons: seasons.map(toSeasonSummary),
        resume: continuing && { ...playTargetOf(continuing), isNext: Boolean(continuing.isNext) },
        playTarget: playTargetOf(resume),
        inWatchlist: Boolean(listed),
      }),
    });
  };

  // V3: shared genres first, then views, then _id. The visibility and maturity filters are part of the query.
  const getSimilarSeries = async (req, res) => {
    const seed = req.series;
    if (!seed.genres?.length) return res.json({ success: true, items: [] });
    const ids = (await visibleSeriesIds(models, now())).filter((id) => id !== String(seed._id));
    const rows = await models.Series.find({ ...seriesViewerFilter(req.profile), _id: { $in: ids }, genres: { $in: seed.genres } }).limit(100).lean();
    const wanted = new Set(seed.genres.map((g) => g.toLowerCase()));
    const shared = (row) => (row.genres ?? []).filter((g) => wanted.has(g.toLowerCase())).length;
    rows.sort((a, b) => shared(b) - shared(a) || (b.views ?? 0) - (a.views ?? 0) || String(b._id).localeCompare(String(a._id)));
    res.json({ success: true, items: rows.slice(0, 12).map(toSeriesCard) });
  };

  // V4
  const listSeasons = async (req, res) => {
    const seasons = await listVisibleSeasons(models, req.series._id, now());
    res.json({ success: true, items: seasons.map(toSeasonSummary) });
  };

  // ------------------------------------------------------------ admin
  const countsFor = async (series) => (await seriesCounts(models, [series._id])).get(String(series._id));

  // A1
  const adminListSeries = async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
    const q = queryString(req.query.q);
    const status = queryString(req.query.status);
    const filter = {};
    if (q) filter.title = { $regex: escapeRegex(q), $options: "i" };
    if (status === "published") filter.isPublished = true;
    else if (status === "draft") filter.isPublished = false;
    const sort = ADMIN_SORTS[queryString(req.query.sort)] ?? ADMIN_SORTS.updated;

    const [rows, total] = await Promise.all([
      models.Series.find(filter).sort(sort).skip(skip).limit(limit).lean(),
      models.Series.countDocuments(filter),
    ]);
    const counts = await seriesCounts(models, rows.map((row) => row._id));
    res.json({ success: true, items: rows.map((row) => toAdminSeries(row, counts.get(String(row._id)))), pagination: buildPagination(page, limit, total) });
  };

  // A2: series plus ALL seasons (drafts too) with counts; episodes have their own admin list
  const adminGetSeries = async (req, res) => {
    const seasons = await models.Season.find({ series: req.series._id }).sort({ seasonNumber: 1 }).lean();
    const [counts, perSeason] = await Promise.all([countsFor(req.series), seasonCounts(models, seasons.map((s) => s._id))]);
    res.json({
      success: true,
      series: { ...toAdminSeries(req.series, counts), seasons: seasons.map((s) => toAdminSeason(s, perSeason.get(String(s._id)))) },
    });
  };

  // A3
  const createSeries = async (req, res) => {
    const fields = pick(req.body, SERIES_FIELDS);
    await assertSeriesUnique({ title: fields.title, releaseYear: fields.releaseYear }, models);
    const series = await models.Series.create({ ...fields, isPublished: false, views: 0, createdBy: req.user._id });
    logAdmin("create-series", req, series._id);
    res.status(201).json({ success: true, series: toAdminSeries(series, await countsFor(series)) });
  };

  // A4: allow-listed fields only. isPublished can only change through setSeriesPublished.
  const updateSeries = async (req, res) => {
    const series = req.series;
    const fields = pick(req.body, SERIES_FIELDS);
    const title = fields.title ?? series.title;
    const releaseYear = fields.releaseYear ?? series.releaseYear;
    if (title !== series.title || releaseYear !== series.releaseYear) {
      await assertSeriesUnique({ title, releaseYear, excludeId: series._id }, models);
    }
    series.set(fields);
    await series.save();
    logAdmin("update-series", req, series._id);
    res.json({ success: true, series: toAdminSeries(series, await countsFor(series)) });
  };

  // A5: idempotent. Publishing needs a published season that has a published episode.
  const setSeriesPublished = async (req, res) => {
    const series = req.series;
    const want = req.body.isPublished;
    if (series.isPublished !== want) {
      if (want) await assertCanPublishSeries(series, models);
      series.isPublished = want;
      if (want && !series.publishedAt) series.publishedAt = now(); // first publish only
      await series.save();
      logAdmin(want ? "publish-series" : "unpublish-series", req, series._id);
    }
    res.json({ success: true, series: toAdminSeries(series, await countsFor(series)) });
  };

  // A6
  const deleteSeries = async (req, res) => {
    const result = await cascadeDeleteSeries(req.series, { cascade: req.query.cascade === "true", models });
    logAdmin("delete-series", req, req.series._id);
    res.json({ success: true, ...result });
  };

  return { listSeries, getSeries, getSimilarSeries, listSeasons, adminListSeries, adminGetSeries, createSeries, updateSeries, setSeriesPublished, deleteSeries };
};

export const {
  listSeries, getSeries, getSimilarSeries, listSeasons, adminListSeries, adminGetSeries, createSeries, updateSeries, setSeriesPublished, deleteSeries,
} = createSeriesController();
