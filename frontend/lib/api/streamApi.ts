import axiosInstance from "@/lib/axios";
import type { StreamGrant } from "@/lib/types";
import { API_BASE } from "@/lib/apiBase";

export { API_BASE };
const API_ORIGIN = API_BASE.replace(/\/api\/?$/, "");

type MintArgs = {
  contentId: string;
  profileId?: string;
  contentType?: string;
  /** Admin only: preview any title (even unpublished) without a profile. */
  preview?: boolean;
  /** Task 4: ask for a quality. Above the plan's cap the server answers 403 QUALITY_NOT_ALLOWED. Omit for "best allowed". */
  quality?: number;
};

export const streamApi = {
  /** All permission checks happen here, once. The returned URL carries a signed, expiring token. */
  mint: async ({ contentId, profileId, contentType = "movie", preview, quality }: MintArgs): Promise<StreamGrant> => {
    const { data } = await axiosInstance.post("/stream/token", { contentId, profileId, contentType, preview, quality });
    return {
      url: `${API_ORIGIN}${data.url}`,
      expiresAt: data.expiresAt,
      ttlSec: data.ttlSec,
      quality: data.quality ?? null,
      availableQualities: Array.isArray(data.availableQualities) ? data.availableQualities : [],
      maxStreams: data.maxStreams ?? null,
    };
  },
};
