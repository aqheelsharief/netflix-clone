// Admin reads that include drafts, the movie publish toggle and bulk. Writes reuse the public controllers.
import { adminContentService } from "../../services/adminContentService.js";
import { actorOf, item, items } from "./respond.js";

export const createContentController = ({ content = adminContentService } = {}) => ({
  async listAdminMovies(req, res) {
    res.json(await content.listMovies(req.query));
  },
  async getAdminMovie(req, res) {
    item(res, await content.getMovie(req.params.movieId));
  },
  async setMoviePublished(req, res) {
    const { isPublished } = req.body;
    const movie = await content.setPublished(actorOf(req), "movie", req.params.movieId, isPublished);
    item(res, movie, { message: isPublished ? "Published" : "Unpublished" });
  },
  async listAdminSeries(req, res) {
    res.json(await content.listSeries(req.query));
  },
  async listAdminSeasons(req, res) {
    items(res, await content.listSeasons(req.query.series));
  },
  async listAdminEpisodes(req, res) {
    items(res, await content.listEpisodes(req.query.season));
  },
  async bulkContent(req, res) {
    res.json({ success: true, ...(await content.bulk(actorOf(req), req.body)) });
  },
});
