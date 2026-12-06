import type { ApiErrorInfo } from "@/lib/types";

// Turns any axios/network error into { message, code, retryAfterSec, fields }.
export function getApiError(error: unknown, fallback = "Something went wrong"): ApiErrorInfo {
  const e = error as {
    response?: { status?: number; data?: Partial<ApiErrorInfo> };
    request?: unknown;
    message?: string;
  };
  const data = e?.response?.data;
  if (data && typeof data === "object") {
    return {
      message: data.message || fallback,
      code: data.code,
      retryAfterSec: data.retryAfterSec,
      fields: data.fields,
      status: e.response?.status,
      data: data as Record<string, unknown>,
    };
  }
  if (e?.request) return { message: "Cannot reach the server. Please try again." };
  return { message: e?.message || fallback };
}
