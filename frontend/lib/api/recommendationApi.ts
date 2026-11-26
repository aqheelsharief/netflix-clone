import axiosInstance from "@/lib/axios";
import type { HomeResponse, PageResponse, SearchResponse, SimilarResponse } from "@/lib/types";

/*
| Thin wrappers over the recommendation endpoints. Every call takes an AbortSignal (profile switch,
| query change or unmount cancels it) and none retries: retrying is the hook's decision.
| Errors are plain axios errors: use getApiError(error).code (RATE_LIMITED, CONTENT_RESTRICTED, NOT_FOUND).
| Nothing here is stored in the browser: the server cache is the only cache.
*/
export const recommendationApi = {
  home: async (profileId: string, signal?: AbortSignal): Promise<HomeResponse> =>
    (await axiosInstance.get("/recommendations/home", { params: { profileId }, signal })).data,

  page: async (
    profileId: string,
    { snapshotId, page, limit = 20 }: { snapshotId: string; page: number; limit?: number },
    signal?: AbortSignal,
  ): Promise<PageResponse> =>
    (await axiosInstance.get("/recommendations", { params: { profileId, snapshotId, page, limit }, signal })).data,

  similar: async (profileId: string, movieId: string, signal?: AbortSignal): Promise<SimilarResponse> =>
    (await axiosInstance.get(`/recommendations/similar/${movieId}`, { params: { profileId }, signal })).data,

  search: async (profileId: string, q: string, signal?: AbortSignal): Promise<SearchResponse> =>
    (await axiosInstance.get("/recommendations/search", { params: { profileId, q }, signal })).data,
};
