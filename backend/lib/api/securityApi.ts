import axiosInstance from "@/lib/axios";
import type { SecuritySettings } from "@/lib/types";

export const securityApi = {
  getSettings: async (): Promise<SecuritySettings> =>
    (await axiosInstance.get("/account/security-settings")).data.settings,
  saveSettings: async (settings: SecuritySettings): Promise<SecuritySettings> =>
    (await axiosInstance.put("/account/security-settings", settings)).data.settings,
  /** Public endpoint: the emailed token is the credential. */
  consumeRevokeLink: (token: string) => axiosInstance.post("/security/revoke", { token }),
};
