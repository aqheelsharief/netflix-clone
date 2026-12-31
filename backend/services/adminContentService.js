// Admin content lists, publishing and bulk actions. Publish rules and cascade deletes are REUSED from Task 5.
import fs from "node:fs";
import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import HttpError from "../utils/HttpError.js";
import { ADMIN_LIMITS, MATURITY_LEVELS } from "../config/constants.js";
import { can } from "../config/permissions.js";
import { parseListQuery, buildListResponse } from "../utils/listQuery.js";
import { movieAdminView } from "../utils/serializers/admin.js";
import { toAdminSeries, toAdminSeason, toAdminEpisode } from "../utils/serializers/index.js";
import { seriesCounts, seasonCounts, assertCanPublishSeries, assertCanPublishSeason, assertCanPublishEpisode } from "./adminCatalogService.js";
import * as cleanup from "./seriesCleanupService.js";
import { removeMovie } from "./movieService.js";
import { adminUserService } from "./adminUserService.js";
import { auditService } from "./auditService.js";
import { resolveVideoFile } from "../config/paths.js";
import { batched } from "../utils/batched.js";
import { invalidation as recInvalidation } from "./recommendation/index.js";

export const MOVIE_SPEC = Object.freeze({
  sortable: ["createdAt", "title", "views", "year", "updatedAt", "publishedAt"],
  defaultSort: "createdAt:desc",
  searchFields: ["title"],
  filters: { isPublished: "bool", maturityRating: [...MATURITY_LEVELS], genres: "string", language: "string", year: "string" },
  dateField: "createdAt",
});
export const SERIES_SPEC = Object.freeze({
  sortable: ["createdAt", "title", "views", "releaseYear", "updatedAt"],
  defaultSort: "createdAt:desc",
  searchFields: ["title"],
  filters: { isPublished: "bool", maturityRating: [...MATURITY_LEVELS], genres: "string" },
  dateField: "createdAt",
});

// A hosted URL cannot be checked from here; a local upload must really be on disk.
const videoExists = async (url) => {
  const file = resolveVideoFile(url);
  if (!file) return /^https?:\/\//i.test(url);
  return fs.promises.access(file).then(() => true, () => false);
};

const TYPES = ["movie", "series", "season", "episode"];
const BULK_ACTIONS = { movie: ["publish", "unpublish", "delete"], series: ["publish", "unpublish", "delete"], season: ["publish", "unpublish"], episode: ["publish", "unpublish"], user: ["activate", "deactivate"] };

export const createAdminContentService = ({
  models = { Movie, Series, Season, Episode },
  cleanupModels = cleanup.defaultModels,
  deleteSeries = cleanup.deleteSeries,
  deleteMovie = removeMovie,
  users = adminUserService,
  audit = auditService,
  invalidation = recInvalidation,
  now = () => new Date(),
  hasVideoFile = videoExists,
} = {}) => {
  const assertCanPublishMovie = async (movie) => {
    const fields = {};
    for (const name of ["title", "description", "poster"]) if (!movie[name]) fields[name] = "required";
    if (!movie.videoUrl) fields.video = "required";
    else if (!(await hasVideoFile(movie.videoUrl))) fields.video = "missing file";
    if (Object.keys(fields).length) {
      throw new HttpError(409, `Movie cannot be published. Missing: ${Object.keys(fields).join(", ")}.`, "PUBLISH_BLOCKED", { fields });
    }
  };

  const paged = async (model, spec, query) => {
    const { filter, sort, skip, limit, page } = parseListQuery(query, spec);
    const [rows, total] = await Promise.all([model.find(filter).sort(sort).skip(skip).limit(limit).lean(), model.countDocuments(filter)]);
    return { rows, total, page, limit };
  };

  const listMovies = async (query) => {
    const { rows, total, page, limit } = await paged(models.Movie, MOVIE_SPEC, query);
    return buildListResponse(rows.map(movieAdminView), total, page, limit);
  };
  const listSeries = async (query) => {
    const { rows, total, page, limit } = await paged(models.Series, SERIES_SPEC, query);
    const counts = await seriesCounts(models, rows.map((r) => r._id));
    return buildListResponse(rows.map((r) => toAdminSeries(r, counts.get(String(r._id)))), total, page, limit);
  };
  const listSeasons = async (seriesId) => {
    const rows = await models.Season.find({ series: seriesId }).sort({ seasonNumber: 1 }).lean();
    const counts = await seasonCounts(models, rows.map((r) => r._id));
    return rows.map((r) => toAdminSeason(r, counts.get(String(r._id))));
  };
  const listEpisodes = async (seasonId) =>
    (await models.Episode.find({ season: seasonId }).sort({ episodeNumber: 1 }).lean()).map(toAdminEpisode);

  const modelOf = (type) => ({ movie: models.Movie, series: models.Series, season: models.Season, episode: models.Episode })[type];

  const load = async (type, id) => {
    if (!TYPES.includes(type)) throw new HttpError(400, "Unknown content type", "VALIDATION_ERROR");
    const doc = await modelOf(type).findById(id);
    if (!doc) throw new HttpError(404, `${type} not found`, "NOT_FOUND");
    return doc;
  };

  const labelOf = (type, doc) => doc.title || (type === "season" ? `Season ${doc.seasonNumber}` : "");

  // Returns true when something changed.
  const applyPublished = async (type, doc, want) => {
    if (doc.isPublished === want) return false;
    if (want && type === "movie") await assertCanPublishMovie(doc);
    if (want && type === "series") await assertCanPublishSeries(doc, models);
    if (want && type === "season") await assertCanPublishSeason(doc, models);
    if (want && type === "episode") assertCanPublishEpisode(doc);
    doc.isPublished = want;
    if (want && (type === "movie" || type === "series") && !doc.publishedAt) doc.publishedAt = now();
    await doc.save();
    return true;
  };

  const setPublished = async (actor, type, id, isPublished) => {
    const doc = await load(type, id);
    const changed = await applyPublished(type, doc, isPublished);
    if (changed) invalidation.onCatalogChanged();
    // A no-op is still recorded, so the trail shows the attempt.
    await audit.record({
      actor, action: `${type}.${isPublished ? "publish" : "unpublish"}`, targetType: type, targetId: doc._id,
      targetLabel: labelOf(type, doc), meta: { noop: !changed },
    });
    return type === "movie" ? movieAdminView(doc) : { id: String(doc._id), isPublished: doc.isPublished };
  };

  const runOne = async (actor, type, action, id) => {
    if (type === "user") {
      await users.setActive(actor, id, action === "activate", "bulk action");
      return;
    }
    const doc = await load(type, id);
    if (action !== "delete") {
      await applyPublished(type, doc, action === "publish");
      return;
    }
    if (type === "movie") await deleteMovie(doc);
    else await deleteSeries(doc, { cascade: true, models: cleanupModels });
    await audit.record({ actor, action: `${type}.delete`, targetType: type, targetId: id, targetLabel: labelOf(type, doc), meta: { via: "bulk" } });
  };

  // Each id is processed on its own: one failure never stops the rest (D11).
  const bulk = async (actor, { type, action, ids } = {}) => {
    if (!BULK_ACTIONS[type]?.includes(action)) throw new HttpError(400, "That bulk action is not available", "VALIDATION_ERROR");
    const needed = type === "user" ? "users:write" : action === "delete" ? "content:delete" : "content:write";
    if (!can(actor.role, needed)) throw new HttpError(403, "You do not have permission for this action", "FORBIDDEN");
    if (!Array.isArray(ids) || !ids.length || ids.some((i) => typeof i !== "string" || !/^[a-f\d]{24}$/i.test(i))) {
      throw new HttpError(400, "ids must be a list of valid ids", "VALIDATION_ERROR", { fields: { ids: "Invalid list" } });
    }
    const unique = [...new Set(ids)];
    if (unique.length > ADMIN_LIMITS.BULK_MAX) throw new HttpError(400, `At most ${ADMIN_LIMITS.BULK_MAX} items at a time`, "BULK_TOO_MANY");

    const results = [];
    for (const id of unique) {
      try {
        await runOne(actor, type, action, id);
        results.push({ id, ok: true });
      } catch (error) {
        const known = error instanceof HttpError;
        if (!known) console.error(`[admin] bulk ${type}.${action} ${id}: ${error.message}`);
        results.push({ id, ok: false, code: known ? error.code : "INTERNAL_ERROR", message: known ? error.message : "Failed" });
      }
    }
    const failCount = results.filter((r) => !r.ok).length;
    const okCount = results.length - failCount;
    if (okCount && type !== "user") invalidation.onCatalogChanged();
    await audit.record({
      actor, action: `bulk.${action}`, targetType: "bulk",
      meta: { type, count: results.length, failCount, ids: unique },
      result: failCount === 0 ? "success" : okCount === 0 ? "failure" : "partial",
    });
    return { results, okCount, failCount };
  };

  const getMovie = async (id) => movieAdminView(await load("movie", id));

  const exportOf = (model, spec, enrich) => async (query) => {
    const { filter, sort } = parseListQuery(query, spec);
    const cursor = model().find(filter).sort(sort).lean().cursor();
    return { total: await model().countDocuments(filter), cursor: enrich ? batched(cursor, enrich) : cursor };
  };
  const withCounts = async (rows) => {
    const counts = await seriesCounts(models, rows.map((r) => r._id));
    return rows.map((r) => ({ ...r, ...counts.get(String(r._id)) }));
  };

  return {
    listMovies, listSeries, listSeasons, listEpisodes, getMovie, setPublished, bulk,
    exportMovies: exportOf(() => models.Movie, MOVIE_SPEC),
    exportSeries: exportOf(() => models.Series, SERIES_SPEC, withCounts),
  };
};

export const adminContentService = createAdminContentService();
