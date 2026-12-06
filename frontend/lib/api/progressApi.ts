import axiosInstance from "@/lib/axios";
import { API_BASE } from "@/lib/api/streamApi";
import type { ApiMovie } from "@/lib/movieApi";
import type { PlaybackProgress, ProgressPayload } from "@/lib/types";

/** Continue Watching is mixed. A movie item keeps the Task 2 shape; a series item is ONE card per series with the episode to resume. */
export type ContinueMovieItem = { kind?: "movie"; movie: ApiMovie; progress: PlaybackProgress };
export type ContinueSeriesItem = {
  kind: "series";
  id: string;
  title: string;
  poster: string;
  backdrop: string;
  maturityRating?: string;
  progress: { positionSec: number; durationSec: number; percent: number };
  resume: { episodeId: string; seasonNumber: number; episodeNumber: number; episodeTitle: string; thumbnail: string; positionSec: number; isNext: boolean };
};
export type ContinueItem = ContinueMovieItem | ContinueSeriesItem;

export const progressApi = {
  get: async (profileId: string, contentId: string, contentType = "movie"): Promise<PlaybackProgress | null> =>
    (await axiosInstance.get(`/progress/${contentId}`, { params: { profileId, contentType } })).data.progress,

  put: async (payload: ProgressPayload): Promise<{ saved: boolean; stale: boolean }> =>
    (await axiosInstance.put("/progress", payload)).data,

  /*
  | For the moment the tab is closing. axios cannot outlive the page, `fetch(..., { keepalive: true })` can.
  | (navigator.sendBeacon would be simpler but cannot send the Authorization header our API needs.)
  | Rejects with { status } for HTTP errors and { status: 0 } for network errors, like axios does.
  */
  putKeepalive: async (payload: ProgressPayload): Promise<void> => {
    let token: string | null = null;
    try {
      token = localStorage.getItem("token");
    } catch {
      /* storage blocked */
    }
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/progress`, {
        method: "PUT",
        keepalive: true,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(payload),
      });
    } catch {
      throw { status: 0 };
    }
    if (!response.ok) throw { status: response.status };
  },

  continueWatching: async (profileId: string): Promise<ContinueItem[]> =>
    (await axiosInstance.get("/continue-watching", { params: { profileId } })).data.items,

  removeFromContinue: async (profileId: string, contentId: string, contentType = "movie"): Promise<void> => {
    await axiosInstance.delete(`/continue-watching/${contentId}`, { params: { profileId, contentType } });
  },

  /** Counts one view (server de-duplicates). Fire and forget: never block playback on it. */
  recordView: async (profileId: string, contentId: string, contentType = "movie"): Promise<void> => {
    await axiosInstance.post("/views", { profileId, contentId, contentType });
  },
};
