// One typed function per admin route. The shared axios instance adds the token.
import axiosInstance from "@/lib/axios";
import type { Health, Metric, AdminPlan, PlanPatch, PaymentRow, SubscriptionRow, AuditRow, AdminMovie, AdminSeriesRow, BulkRequest, BulkResult, AdminMe, AdminProfile, AdminSession, AdminUser, AdminUserDetail, LoginRow, MaturityLevel, Paged, UserBilling } from "@/types/admin";

type Query = Record<string, string>;
type Item<T> = { item: T };
const id = encodeURIComponent;

const list = async <T>(url: string, params: Query, signal?: AbortSignal): Promise<Paged<T>> => {
  const { data } = await axiosInstance.get(url, { params, signal });
  return { items: data.items, pagination: data.pagination };
};
const one = async <T>(url: string, signal?: AbortSignal) => (await axiosInstance.get<Item<T>>(url, { signal })).data.item;
const all = async <T>(url: string, signal?: AbortSignal) => (await axiosInstance.get<{ items: T[] }>(url, { signal })).data.items;

export const adminApi = {
  me: (signal?: AbortSignal) => one<AdminMe>("/admin/me", signal),
  plans: (signal?: AbortSignal) => all<AdminPlan>("/admin/plans", signal),
  updatePlan: async (code: string, patch: PlanPatch) => (await axiosInstance.patch(`/admin/plans/${id(code)}`, patch)).data.message as string,
  setPlanActive: async (code: string, isActive: boolean) => (await axiosInstance.patch(`/admin/plans/${id(code)}/active`, { isActive })).data.message as string,
  payments: (params: Query, signal?: AbortSignal) => list<PaymentRow>("/admin/payments", params, signal),
  subscriptions: (params: Query, signal?: AbortSignal) => list<SubscriptionRow>("/admin/subscriptions", params, signal),
  audit: (params: Query, signal?: AbortSignal) => list<AuditRow>("/admin/audit", params, signal),
  auditActions: (signal?: AbortSignal) => all<string>("/admin/audit/actions", signal),
  health: (signal?: AbortSignal) => one<Health>("/admin/health", signal),
  /** One dashboard metric. `range` is { range } or { from, to }. */
  analytics: async <T>(metric: string, range: Query, signal?: AbortSignal) =>
    (await axiosInstance.get<Metric<T>>(`/admin/analytics/${metric}`, { params: range, signal })).data,
  /** The server builds the file from the same filters as the table. */
  exportCsv: async (path: string, params: Query) => {
    const res = await axiosInstance.get<Blob>(path, { params, responseType: "blob", timeout: 0 });
    const name = /filename="?([^";]+)"?/.exec(String(res.headers["content-disposition"] ?? ""))?.[1];
    return { blob: res.data, filename: name?.replace(/[\\/]/g, "_") ?? "export.csv" };
  },

  users: (params: Query, signal?: AbortSignal) => list<AdminUser>("/admin/users", params, signal),
  user: (userId: string, signal?: AbortSignal) => one<AdminUserDetail>(`/admin/users/${id(userId)}`, signal),
  setUserActive: async (userId: string, isActive: boolean, reason?: string) =>
    (await axiosInstance.patch(`/admin/users/${id(userId)}/active`, { isActive, ...(reason ? { reason } : {}) })).data.message as string,
  forceLogout: async (userId: string) => (await axiosInstance.post(`/admin/users/${id(userId)}/logout`)).data.revoked as number,
  changeRole: async (userId: string, role: string, password: string) =>
    (await axiosInstance.patch(`/admin/users/${id(userId)}/role`, { role, password })).data.message as string,
  setNote: async (userId: string, note: string) => (await axiosInstance.patch(`/admin/users/${id(userId)}/note`, { note })).data.message as string,

  userSessions: (userId: string, signal?: AbortSignal) => all<AdminSession>(`/admin/users/${id(userId)}/sessions`, signal),
  revokeSession: async (userId: string, sessionRef: string) => {
    await axiosInstance.delete(`/admin/users/${id(userId)}/sessions/${id(sessionRef)}`);
  },
  userProfiles: (userId: string, signal?: AbortSignal) => all<AdminProfile>(`/admin/users/${id(userId)}/profiles`, signal),
  userBilling: (userId: string, signal?: AbortSignal) => one<UserBilling>(`/admin/users/${id(userId)}/billing`, signal),
  updateProfile: async (profileId: string, body: { name: string; maturityLevel: MaturityLevel; isKids: boolean }) => {
    await axiosInstance.patch(`/admin/profiles/${id(profileId)}`, body);
  },

  movies: (params: Query, signal?: AbortSignal) => list<AdminMovie>("/admin/movies", params, signal),
  movie: (movieId: string, signal?: AbortSignal) => one<AdminMovie>(`/admin/movies/${id(movieId)}`, signal),
  /** Multipart. No timeout: a 100 MB upload on a slow line takes a while. */
  saveMovie: async (movieId: string | null, form: FormData, signal?: AbortSignal, onProgress?: (percent: number) => void) => {
    const { data } = await axiosInstance.request({
      method: movieId ? "patch" : "post",
      url: movieId ? `/admin/movies/${id(movieId)}` : "/admin/movies",
      data: form, signal, timeout: 0,
      onUploadProgress: (e) => e.total && onProgress?.(Math.round((e.loaded / e.total) * 100)),
    });
    return data.movie._id as string;
  },
  publishMovie: async (movieId: string, isPublished: boolean) => {
    await axiosInstance.patch(`/admin/movies/${id(movieId)}/publish`, { isPublished });
  },
  deleteMovie: async (movieId: string) => {
    await axiosInstance.delete(`/admin/movies/${id(movieId)}`);
  },
  series: (params: Query, signal?: AbortSignal) => list<AdminSeriesRow>("/admin/series", params, signal),
  bulkContent: async (body: BulkRequest) => (await axiosInstance.post<BulkResult>("/admin/content/bulk", body)).data,

  loginActivity: (params: Query, signal?: AbortSignal) => list<LoginRow>("/admin/login-activity", params, signal),
};
