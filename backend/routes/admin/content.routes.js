// Movie create/edit/delete reuse the public-API controllers. Series, season and episode WRITES stay on
// /api/series, /api/seasons, /api/episodes (Task 5); the dashboard calls those directly.
import express from "express";
import validate from "../../middleware/validate.js";
import validateObjectId from "../../middleware/validateObjectId.js";
import HttpError from "../../utils/HttpError.js";
import { ADMIN_LIMITS } from "../../config/constants.js";
import { movieTarget } from "../auditTargets.js";
import * as s from "../../validators/admin.schema.js";

// Over the cap gets its own code, so it is checked before the schema.
const capBulk = (req, res, next) => {
  if (Array.isArray(req.body?.ids) && req.body.ids.length > ADMIN_LIMITS.BULK_MAX) {
    throw new HttpError(400, `At most ${ADMIN_LIMITS.BULK_MAX} items at a time`, "BULK_TOO_MANY", { max: ADMIN_LIMITS.BULK_MAX });
  }
  next();
};

export const contentRoutes = ({ c, movies, L, can, log, uploadChain }) => {
  const router = express.Router();
  const id = validateObjectId("movieId");

  router.get("/movies", can("content:read"), validate(s.movies.list, "query"), c.listAdminMovies);
  router.get("/movies/export.csv", can("exports:run"), L.exports, validate(s.movies.export, "query"), c.exportMovies);
  router.get("/movies/:movieId", can("content:read"), id, c.getAdminMovie);
  router.post("/movies", can("content:write"), L.write, L.upload, log("movie.create", movieTarget), ...uploadChain, movies.createMovie);
  router.patch("/movies/:movieId", can("content:write"), L.write, id, L.upload, log("movie.update", movieTarget), ...uploadChain, movies.updateMovie);
  router.delete("/movies/:movieId", can("content:delete"), L.write, id, log("movie.delete", movieTarget), movies.deleteMovie);
  router.patch("/movies/:movieId/publish", can("content:write"), L.write, id, validate(s.publish), c.setMoviePublished);

  router.get("/series", can("content:read"), validate(s.series.list, "query"), c.listAdminSeries);
  router.get("/series/export.csv", can("exports:run"), L.exports, validate(s.series.export, "query"), c.exportSeries);
  router.get("/seasons", can("content:read"), validate(s.seasonsList, "query"), c.listAdminSeasons);
  router.get("/episodes", can("content:read"), validate(s.episodesList, "query"), c.listAdminEpisodes);

  router.post("/content/bulk", can("content:write"), L.write, capBulk, validate(s.contentBulk), c.bulkContent);
  return router;
};
