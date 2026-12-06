// Mirrors the Task 5 backend responses (doc 3 / doc 4). There is NO video path anywhere in these types:
// playback goes through streamApi.mint({ contentType: "episode" }). Admin rows only carry `hasVideo`.

export type Pagination = { page: number; limit: number; total: number; totalPages: number };

export type MaturityRating = "All" | "7+" | "13+" | "16+" | "18+";
export const MATURITY_RATINGS: MaturityRating[] = ["All", "7+", "13+", "16+", "18+"];

// ---------- viewer ----------

export type SeriesCard = {
  kind: "series";
  id: string;
  title: string;
  description: string;
  poster: string;
  backdrop: string;
  genres: string[];
  releaseYear: number;
  maturityRating: string;
  match: number;
  isNewRelease: boolean;
  isTop10: boolean;
  seasonCount?: number;
  episodeCount?: number;
};

export type SeasonSummary = {
  id: string;
  seriesId: string;
  seasonNumber: number;
  title: string;
  description: string;
  poster: string;
  releaseDate: string | null;
  episodeCount: number;
};

/** Where the main button goes. The server decides it; the client only displays it. */
export type PlayTarget = {
  episodeId: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  positionSec: number;
};

/** Present only when the profile started the series and has not finished it. */
export type ResumeInfo = PlayTarget & { isNext: boolean };

export type SeriesDetail = SeriesCard & {
  longDescription: string;
  cast: string[];
  language: string;
  creator: string;
  trailerUrl: string;
  status: string;
  seasons: SeasonSummary[];
  resume: ResumeInfo | null;
  playTarget: PlayTarget | null;
  inWatchlist: boolean;
};

export type EpisodeProgress = { positionSec: number; percent: number; completed: boolean };

export type EpisodeCard = {
  id: string;
  seriesId: string;
  seasonId: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  description: string;
  thumbnail: string;
  durationSec: number;
  releaseDate: string | null;
  progress: EpisodeProgress | null;
};

/** prev / next from the player endpoint. Already crosses seasons and skips unpublished episodes. */
export type EpisodeNav = {
  id: string;
  seriesId: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  thumbnail: string;
  durationSec: number;
};

export type EpisodeDetail = Omit<EpisodeCard, "progress"> & {
  progress: null;
  introStartSec: number | null;
  introEndSec: number | null;
  resumePositionSec: number;
  season: { id: string; seasonNumber: number; title: string };
  series: { id: string; title: string; maturityRating: string };
  prev: EpisodeNav | null;
  next: EpisodeNav | null;
};

export type SeriesListResponse = { success: true; items: SeriesCard[]; pagination: Pagination };
export type SeriesDetailResponse = { success: true; series: SeriesDetail };
export type SimilarSeriesResponse = { success: true; items: SeriesCard[] };
export type SeasonListResponse = { success: true; items: SeasonSummary[] };
export type SeasonEpisodesResponse = { success: true; season: SeasonSummary; items: EpisodeCard[]; pagination: Pagination };
export type EpisodeResponse = { success: true; episode: EpisodeDetail };

// ---------- mixed lists (My List, Continue Watching, search, rows) ----------

/** One card in any list. Movies and series share it; `kind` decides the link and the badge. */
export type TitleSummary = {
  kind: "movie" | "series";
  id: string;
  title: string;
  description?: string;
  poster: string;
  backdrop: string;
  genres: string[];
  maturityRating?: string;
  year?: number;
  seasonCount?: number;
};

// ---------- admin ----------

export type AdminSeries = {
  id: string;
  title: string;
  description: string;
  longDescription: string;
  poster: string;
  backdrop: string;
  genres: string[];
  cast: string[];
  releaseYear: number;
  maturityRating: string;
  language: string;
  creator: string;
  trailerUrl: string;
  status: string;
  match: number;
  isNewRelease: boolean;
  isTop10: boolean;
  views: number;
  isPublished: boolean;
  publishedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  seasonCount: number;
  episodeCount: number;
  publishedEpisodeCount: number;
};

export type AdminSeason = {
  id: string;
  seriesId: string;
  seasonNumber: number;
  title: string;
  description: string;
  poster: string;
  releaseDate: string | null;
  isPublished: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  episodeCount: number;
  publishedEpisodeCount: number;
};

export type AdminEpisode = {
  id: string;
  seriesId: string;
  seasonId: string;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  description: string;
  thumbnail: string;
  durationSec: number;
  releaseDate: string | null;
  introStartSec: number | null;
  introEndSec: number | null;
  /** The stored path never leaves the server; this flag is all the admin UI needs. */
  hasVideo: boolean;
  isPublished: boolean;
  views: number;
  createdAt: string | null;
  updatedAt: string | null;
};

export type AdminSeriesDetail = AdminSeries & { seasons: AdminSeason[] };

/** What a delete reports. `filesFailed` > 0 means some video files could not be removed (a sweep script cleans them). */
export type DeleteReport = { files: number; filesFailed: number; seasons?: number; episodes?: number };
