import axiosInstance from "@/lib/axios";
import type { FeedbackAction, FeedbackState } from "@/lib/types";

// POST /api/feedback, DELETE /api/feedback/:id, GET /api/feedback. profileId travels in the query
// string, the same way every other profile-scoped helper sends it.
export const feedbackApi = {
  send: async (
    profileId: string,
    contentId: string,
    action: FeedbackAction,
    contentType: FeedbackState["contentType"] = "movie",
  ): Promise<FeedbackState> =>
    (await axiosInstance.post("/feedback", { contentId, contentType, action }, { params: { profileId } })).data,

  /** Clears everything for the title, or only `clear` ("sentiment" | "watched"). */
  clear: async (
    profileId: string,
    contentId: string,
    clear?: "sentiment" | "watched",
    contentType: FeedbackState["contentType"] = "movie",
  ): Promise<FeedbackState> =>
    (await axiosInstance.delete(`/feedback/${contentId}`, { params: { profileId, clear, contentType } })).data,

  list: async (profileId: string, signal?: AbortSignal): Promise<FeedbackState[]> =>
    (await axiosInstance.get("/feedback", { params: { profileId }, signal })).data.items,
};
