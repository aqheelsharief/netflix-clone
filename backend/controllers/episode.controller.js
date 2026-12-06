import { defaultModels, deleteEpisode as cascadeDeleteEpisode } from "../services/seriesCleanupService.js";
import { resolveNextEpisode, resolvePrevEpisode } from "../services/episodeNavService.js";
import { resumePositionFor } from "../services/progressService.js";
import { assertCanPublishEpisode, assertEpisodeNumberFree, pick, EPISODE_FIELDS, logAdmin } from "../services/adminCatalogService.js";
import { toEpisodeDetail, toAdminEpisode } from "../utils/serializers/index.js";
import { videoUrlFor } from "../config/paths.js";
import { resolveUploadPath, safeUnlink } from "../utils/safeUnlink.js";
import HttpError from "../utils/HttpError.js";

export const createEpisodeController = ({ models = defaultModels, now = () => new Date(), unlinkOptions } = {}) => {
  // V6: powers the player page and the next-episode overlay
  const getEpisode = async (req, res) => {
    const episode = req.episode;
    const [next, prev, row] = await Promise.all([
      resolveNextEpisode(models, episode, now()),
      resolvePrevEpisode(models, episode, now()),
      models.PlaybackProgress.findOne({ profile: req.profile._id, contentType: "episode", contentId: episode._id }).lean(),
    ]);
    res.json({
      success: true,
      episode: toEpisodeDetail(episode, {
        resumePositionSec: resumePositionFor(row),
        season: { id: String(req.season._id), seasonNumber: req.season.seasonNumber, title: req.season.title || `Season ${req.season.seasonNumber}` },
        series: { id: String(req.series._id), title: req.series.title, maturityRating: req.series.maturityRating },
        prev,
        next,
      }),
    });
  };

  // A12. Order matters: duplicate check first, then insert. On ANY failure the response status is >= 400 and
  // verifyVideoUpload's finish hook removes the uploaded file, so this controller never unlinks on those paths.
  const createEpisode = async (req, res) => {
    if (!req.file) throw new HttpError(400, "Episode video is required", "VALIDATION_ERROR", { fields: { video: "Episode video is required" } });
    const { episodeNumber } = req.body;
    await assertEpisodeNumberFree(req.season._id, episodeNumber, req.season.seasonNumber, null, models);
    const episode = await models.Episode.create({
      ...pick(req.body, EPISODE_FIELDS),
      series: req.series._id, // ownership fields come from the loaders and the saved file, never from the body
      season: req.season._id,
      seasonNumber: req.season.seasonNumber,
      videoUrl: videoUrlFor(req.file.filename),
      isPublished: false,
      views: 0,
    });
    logAdmin("create-episode", req, episode._id);
    res.status(201).json({ success: true, episode: toAdminEpisode(episode) });
  };

  // A13: metadata and/or a replacement video. Save first, delete the old file only after the save worked.
  const updateEpisode = async (req, res) => {
    const episode = req.episode;
    const fields = pick(req.body, EPISODE_FIELDS);
    if (!req.file && !Object.keys(fields).length) {
      throw new HttpError(400, "Send at least one field or a new video", "VALIDATION_ERROR");
    }
    if (fields.episodeNumber !== undefined && fields.episodeNumber !== episode.episodeNumber) {
      await assertEpisodeNumberFree(episode.season, fields.episodeNumber, episode.seasonNumber, episode._id, models);
    }
    const oldPath = resolveUploadPath(episode.videoUrl);
    episode.set(fields);
    let newUrl = null;
    if (req.file) {
      newUrl = videoUrlFor(req.file.filename);
      if (newUrl === episode.videoUrl) throw new HttpError(500, "Replacement video reused the old file name", "INTERNAL_ERROR");
      episode.videoUrl = newUrl;
    }
    await episode.save(); // a failure here leaves the old file untouched; the middleware removes the new one
    if (newUrl && oldPath) await safeUnlink(oldPath, unlinkOptions); // never throws
    logAdmin(newUrl ? "replace-episode-video" : "update-episode", req, episode._id);
    res.json({ success: true, episode: toAdminEpisode(episode) });
  };

  // A14: needs a stored video and a duration; parents do not have to be published. Idempotent.
  const setEpisodePublished = async (req, res) => {
    const episode = req.episode;
    const want = req.body.isPublished;
    if (episode.isPublished !== want) {
      if (want) assertCanPublishEpisode(episode);
      episode.isPublished = want;
      await episode.save();
      logAdmin(want ? "publish-episode" : "unpublish-episode", req, episode._id);
    }
    res.json({ success: true, episode: toAdminEpisode(episode) });
  };

  // A15
  const deleteEpisode = async (req, res) => {
    const result = await cascadeDeleteEpisode(req.episode, { models, unlinkOptions });
    logAdmin("delete-episode", req, req.episode._id);
    res.json({ success: true, ...result });
  };

  return { getEpisode, createEpisode, updateEpisode, setEpisodePublished, deleteEpisode };
};

export const { getEpisode, createEpisode, updateEpisode, setEpisodePublished, deleteEpisode } = createEpisodeController();
