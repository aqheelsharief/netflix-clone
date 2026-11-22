import axiosInstance from "@/lib/axios";
import type { ActivityItem, SessionItem } from "@/lib/types";

export const sessionsApi = {
  list: async (): Promise<SessionItem[]> => (await axiosInstance.get("/sessions")).data.sessions,
  activity: async (): Promise<ActivityItem[]> =>
    (await axiosInstance.get("/sessions/activity")).data.activity,
  /** `wasCurrent` is true when the revoked session is the one making this request. */
  revoke: async (id: string): Promise<{ wasCurrent: boolean }> =>
    (await axiosInstance.delete(`/sessions/${id}`)).data,
  revokeOthers: async (): Promise<{ revokedCount: number }> =>
    (await axiosInstance.post("/sessions/revoke-others")).data,
};
