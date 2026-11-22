import axiosInstance from "@/lib/axios";

export const authApi = {
  logout: () => axiosInstance.post("/auth/logout"),
  logoutAll: (includeCurrent = true) => axiosInstance.post("/auth/logout-all", { includeCurrent }),
  changePassword: (currentPassword: string, newPassword: string) =>
    axiosInstance.post("/auth/change-password", { currentPassword, newPassword }),
  resetPassword: (token: string, newPassword: string) =>
    axiosInstance.post("/auth/reset-password", { token, newPassword }),
};
