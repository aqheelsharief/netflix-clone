import axiosInstance from "@/lib/axios";
import type {
  EpisodeResponse, SeasonEpisodesResponse, SeasonListResponse, SeriesDetailResponse, SeriesListResponse, SimilarSeriesResponse,
} from "@/lib/seriesTypes";

/*
| Viewer calls for series (doc 3 V1 to V6). One function per route. profileId is an explicit argument
| (components never build query strings) and every call takes an AbortSignal.
| Errors are plain axios errors: branch on getApiError(error).code (NOT_FOUND, CONTENT_RESTRICTED, RATE_LIMITED).
*/
export type SeriesListParams = { page?: number; limit?: number; q?: string; genre?: string; sort?: "newest" | "title" | "popular" };

export const seriesApi = {
  list: async (profileId: string, params: SeriesListParams = {}, signal?: AbortSignal): Promise<SeriesListResponse> =>
    (await axiosInstance.get("/series", { params: { profileId, ...params }, signal })).data,

  get: async (profileId: string, seriesId: string, signal?: AbortSignal): Promise<SeriesDetailResponse> =>
    (await axiosInstance.get(`/series/${seriesId}`, { params: { profileId }, signal })).data,

  similar: async (profileId: string, seriesId: string, signal?: AbortSignal): Promise<SimilarSeriesResponse> =>
    (await axiosInstance.get(`/series/${seriesId}/similar`, { params: { profileId }, signal })).data,

  seasons: async (profileId: string, seriesId: string, signal?: AbortSignal): Promise<SeasonListResponse> =>
    (await axiosInstance.get(`/series/${seriesId}/seasons`, { params: { profileId }, signal })).data,

  seasonEpisodes: async (
    profileId: string,
    seriesId: string,
    seasonNumber: number | string,
    { page = 1, limit = 50 }: { page?: number; limit?: number } = {},
    signal?: AbortSignal,
  ): Promise<SeasonEpisodesResponse> =>
    (await axiosInstance.get(`/series/${seriesId}/seasons/${seasonNumber}/episodes`, { params: { profileId, page, limit }, signal })).data,

  episode: async (profileId: string, episodeId: string, signal?: AbortSignal): Promise<EpisodeResponse> =>
    (await axiosInstance.get(`/episodes/${episodeId}`, { params: { profileId }, signal })).data,
};
