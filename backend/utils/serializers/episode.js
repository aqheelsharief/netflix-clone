const id = (value) => (value === null || value === undefined ? null : String(value));
const iso = (value) => (value ? new Date(value).toISOString() : null);

// Viewer card. NEVER videoUrl: playback goes through POST /api/stream/token.
export const toEpisodeCard = (episode, progress = null) => ({
  id: id(episode._id),
  seriesId: id(episode.series),
  seasonId: id(episode.season),
  seasonNumber: episode.seasonNumber,
  episodeNumber: episode.episodeNumber,
  title: episode.title,
  description: episode.description ?? "",
  thumbnail: episode.thumbnail,
  durationSec: episode.durationSec,
  releaseDate: iso(episode.releaseDate),
  progress,
});

export const toEpisodeDetail = (episode, extra = {}) => ({
  ...toEpisodeCard(episode),
  introStartSec: episode.introStartSec ?? null,
  introEndSec: episode.introEndSec ?? null,
  ...extra,
});

export const toAdminEpisode = (episode) => ({
  id: id(episode._id),
  seriesId: id(episode.series),
  seasonId: id(episode.season),
  seasonNumber: episode.seasonNumber,
  episodeNumber: episode.episodeNumber,
  title: episode.title,
  description: episode.description ?? "",
  thumbnail: episode.thumbnail,
  durationSec: episode.durationSec,
  releaseDate: iso(episode.releaseDate),
  introStartSec: episode.introStartSec ?? null,
  introEndSec: episode.introEndSec ?? null,
  hasVideo: Boolean(episode.videoUrl), // the stored path itself stays on the server
  isPublished: Boolean(episode.isPublished),
  views: episode.views ?? 0,
  createdAt: iso(episode.createdAt),
  updatedAt: iso(episode.updatedAt),
});
