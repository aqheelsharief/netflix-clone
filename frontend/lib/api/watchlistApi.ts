import axiosInstance from "@/lib/axios";
import type { TitleSummary } from "@/lib/seriesTypes";

export type WatchlistKind = "all" | "movie" | "series";
export type WatchlistItem = TitleSummary & { addedAt?: string };

/*
| My List for movies AND series. The id is a movie id or a series id, `kind` says which.
| A 409 on add means "already in the list": callers treat it as success.
*/
export const watchlistApi = {
  list: async (profileId: string, kind: WatchlistKind = "all", signal?: AbortSignal): Promise<WatchlistItem[]> => {
    const data = (await axiosInstance.get("/watchlist", { params: { profileId, kind }, signal })).data;
    // the backend sends mixed `items` (movie cards carry `year` and `genres`, series cards `releaseYear`)
    return (data.items ?? []).map(
      (raw: Record<string, unknown>): WatchlistItem => ({
        kind: raw.kind as "movie" | "series",
        id: String(raw.id),
        title: String(raw.title ?? ""),
        description: raw.description as string | undefined,
        poster: String(raw.poster ?? ""),
        backdrop: String(raw.backdrop ?? ""),
        genres: (raw.genres as string[]) ?? [],
        maturityRating: raw.maturityRating as string | undefined,
        year: (raw.year ?? raw.releaseYear) as number | undefined,
        seasonCount: raw.seasonCount as number | undefined,
        addedAt: raw.addedAt as string | undefined,
      }),
    );
  },

  add: async (profileId: string, id: string, kind: "movie" | "series"): Promise<void> => {
    await axiosInstance.post(`/watchlist/${id}`, { profileId, kind });
  },

  remove: async (profileId: string, id: string, kind: "movie" | "series"): Promise<void> => {
    await axiosInstance.delete(`/watchlist/${id}`, { params: { profileId, kind } });
  },
};
