import axiosInstance from "@/lib/axios";
import type { StreamGrant } from "@/lib/types";

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";
const API_ORIGIN = API_BASE.replace(/\/api\/?$/, "");

type MintArgs = {
  contentId: string;
  profileId?: string;
  contentType?: string;
  /** Admin only: preview any title (even unpublished) without a profile. */
  preview?: boolean;
};

export const streamApi = {
  /** All permission checks happen here, once. The returned URL carries a signed, expiring token. */
  mint: async ({ contentId, profileId, contentType = "movie", preview }: MintArgs): Promise<StreamGrant> => {
    const { data } = await axiosInstance.post("/stream/token", { contentId, profileId, contentType, preview });
    return {
      url: `${API_ORIGIN}${data.url}`,
      expiresAt: data.expiresAt,
      ttlSec: data.ttlSec,
    };
  },
};
