import { releasedFilter } from "./visibilityService.js";

/*
| Next / previous episode (S19). Episode order is the pair (seasonNumber, episodeNumber) ascending, so the
| last episode of season 1 is followed by episode 1 of season 2, and numbering gaps are fine.
| Pure helpers first (the logic), thin database functions after (one query each, no loops).
*/

export const compareEpisodes = (a, b) =>
  a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber;

// Nearest LATER / EARLIER episode of an unsorted list, or null.
export const pickAfter = (candidates, current) =>
  candidates.filter((c) => compareEpisodes(c, current) > 0).sort(compareEpisodes)[0] ?? null;

export const pickBefore = (candidates, current) =>
  candidates.filter((c) => compareEpisodes(c, current) < 0).sort(compareEpisodes).at(-1) ?? null;

// What the API returns for a neighbour. Never the video path (playback goes through the stream token).
export const toEpisodeSummary = (episode) =>
  episode && {
    id: String(episode._id),
    seriesId: String(episode.series),
    seasonNumber: episode.seasonNumber,
    episodeNumber: episode.episodeNumber,
    title: episode.title,
    thumbnail: episode.thumbnail,
    durationSec: episode.durationSec,
  };

// Ids of the series' seasons a viewer may see (a hidden season's episodes must never be offered).
const visibleSeasonIds = async ({ Season }, seriesId, now) => {
  const seasons = await Season.find({ series: seriesId, ...releasedFilter(now) }).select("_id").lean();
  return seasons.map((season) => season._id);
};

const neighbour = async (models, episode, now, direction) => {
  const seasonIds = await visibleSeasonIds(models, episode.series, now);
  if (!seasonIds.length) return null;
  const later = direction === "next";
  const found = await models.Episode.find({
    series: episode.series,
    season: { $in: seasonIds },
    $and: [
      releasedFilter(now),
      {
        $or: [
          { seasonNumber: episode.seasonNumber, episodeNumber: later ? { $gt: episode.episodeNumber } : { $lt: episode.episodeNumber } },
          { seasonNumber: later ? { $gt: episode.seasonNumber } : { $lt: episode.seasonNumber } },
        ],
      },
    ],
  })
    .sort({ seasonNumber: later ? 1 : -1, episodeNumber: later ? 1 : -1 })
    .limit(1)
    .lean();
  return toEpisodeSummary(found[0] ?? null);
};

export const resolveNextEpisode = (models, episode, now = new Date()) => neighbour(models, episode, now, "next");
export const resolvePrevEpisode = (models, episode, now = new Date()) => neighbour(models, episode, now, "prev");

// First visible season's first visible episode (the Play button when there is no progress).
export const resolveFirstEpisode = async (models, seriesId, now = new Date()) => {
  const seasonIds = await visibleSeasonIds(models, seriesId, now);
  if (!seasonIds.length) return null;
  const found = await models.Episode.find({ series: seriesId, season: { $in: seasonIds }, ...releasedFilter(now) })
    .sort({ seasonNumber: 1, episodeNumber: 1 })
    .limit(1)
    .lean();
  return toEpisodeSummary(found[0] ?? null);
};
