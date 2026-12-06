import axiosInstance from "@/lib/axios";
import type { AxiosProgressEvent } from "axios";
import type { AdminEpisode, AdminSeason, AdminSeriesDetail, AdminSeries, DeleteReport, Pagination } from "@/lib/seriesTypes";

/*
| Admin calls (doc 3 A1 to A15). Admin pages call ONLY these, never the viewer routes.
| Uploads: FormData with the file under the exact field name "video". Content-Type is NOT set by hand:
| the axios instance deletes it for FormData so the browser adds the multipart boundary.
*/
export type AdminSeriesBody = {
  title: string;
  description: string;
  longDescription?: string;
  poster: string;
  backdrop: string;
  genres?: string[];
  cast?: string[];
  releaseYear: number;
  maturityRating: string;
  language?: string;
  creator?: string;
  trailerUrl?: string;
};
export type AdminSeasonBody = { seasonNumber?: number; title?: string; description?: string; poster?: string; releaseDate?: string | null };

export type UploadOptions = { onProgress?: (event: AxiosProgressEvent) => void; signal?: AbortSignal };

const seriesOf = (res: { data: { series: AdminSeries } }) => res.data.series;
const seasonOf = (res: { data: { season: AdminSeason } }) => res.data.season;
const episodeOf = (res: { data: { episode: AdminEpisode } }) => res.data.episode;
const reportOf = (res: { data: { deleted: DeleteReport } }) => res.data.deleted;

export const seriesAdminApi = {
  // ---- series ----
  list: async (
    params: { page?: number; limit?: number; q?: string; status?: "published" | "draft"; sort?: string },
    signal?: AbortSignal,
  ): Promise<{ items: AdminSeries[]; pagination: Pagination }> => (await axiosInstance.get("/series/admin/list", { params, signal })).data,

  get: async (seriesId: string, signal?: AbortSignal): Promise<AdminSeriesDetail> =>
    (await axiosInstance.get(`/series/admin/${seriesId}`, { signal })).data.series,

  create: async (body: AdminSeriesBody): Promise<AdminSeries> => seriesOf(await axiosInstance.post("/series", body)),
  update: async (seriesId: string, body: Partial<AdminSeriesBody>): Promise<AdminSeries> => seriesOf(await axiosInstance.patch(`/series/${seriesId}`, body)),
  publishSeries: async (seriesId: string, isPublished: boolean): Promise<AdminSeries> =>
    seriesOf(await axiosInstance.patch(`/series/${seriesId}/publish`, { isPublished })),
  removeSeries: async (seriesId: string, cascade = false): Promise<DeleteReport> =>
    reportOf(await axiosInstance.delete(`/series/${seriesId}`, { params: cascade ? { cascade: true } : {} })),

  // ---- seasons ----
  createSeason: async (seriesId: string, body: AdminSeasonBody & { seasonNumber: number }): Promise<AdminSeason> =>
    seasonOf(await axiosInstance.post(`/series/${seriesId}/seasons`, body)),
  updateSeason: async (seasonId: string, body: Omit<AdminSeasonBody, "seasonNumber">): Promise<AdminSeason> =>
    seasonOf(await axiosInstance.patch(`/seasons/${seasonId}`, body)),
  publishSeason: async (seasonId: string, isPublished: boolean): Promise<{ season: AdminSeason; warnings?: string[] }> =>
    (await axiosInstance.patch(`/seasons/${seasonId}/publish`, { isPublished })).data,
  removeSeason: async (seasonId: string, cascade = false): Promise<DeleteReport> =>
    reportOf(await axiosInstance.delete(`/seasons/${seasonId}`, { params: cascade ? { cascade: true } : {} })),

  // ---- episodes ----
  listEpisodes: async (seasonId: string, signal?: AbortSignal): Promise<AdminEpisode[]> =>
    (await axiosInstance.get(`/seasons/${seasonId}/episodes`, { signal })).data.items,

  /** `form` holds the text fields and the file under the name "video" (see buildEpisodeForm in the admin components). */
  createEpisode: async (seasonId: string, form: FormData, { onProgress, signal }: UploadOptions = {}): Promise<AdminEpisode> =>
    episodeOf(await axiosInstance.post(`/seasons/${seasonId}/episodes`, form, { onUploadProgress: onProgress, signal, timeout: 0 })),
  updateEpisode: async (episodeId: string, form: FormData, { onProgress, signal }: UploadOptions = {}): Promise<AdminEpisode> =>
    episodeOf(await axiosInstance.patch(`/episodes/${episodeId}`, form, { onUploadProgress: onProgress, signal, timeout: 0 })),
  publishEpisode: async (episodeId: string, isPublished: boolean): Promise<AdminEpisode> =>
    episodeOf(await axiosInstance.patch(`/episodes/${episodeId}/publish`, { isPublished })),
  removeEpisode: async (episodeId: string): Promise<DeleteReport> => reportOf(await axiosInstance.delete(`/episodes/${episodeId}`)),
};
