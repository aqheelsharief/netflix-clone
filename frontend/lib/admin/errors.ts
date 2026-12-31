import { getApiError } from "@/lib/api/apiError";

export type AdminError = {
  status?: number;
  code?: string;
  message: string;
  fields?: Record<string, string>;
  retryAfterSec?: number;
  required?: string;
};

export const toAdminError = (error: unknown): AdminError => {
  const info = getApiError(error) as ReturnType<typeof getApiError> & { data?: Record<string, unknown> };
  return {
    status: info.status,
    code: info.code,
    message: info.message,
    fields: info.fields as Record<string, string> | undefined,
    retryAfterSec: info.retryAfterSec,
    required: info.data?.required as string | undefined,
  };
};

export const isCancel = (error: unknown) => {
  const e = error as { code?: string; name?: string };
  return e?.code === "ERR_CANCELED" || e?.name === "CanceledError" || e?.name === "AbortError";
};

/** One sentence for a toast or an error box. */
export const describeError = (error: AdminError) => {
  if (error.status === 429) return `Too many requests. Try again in ${error.retryAfterSec ?? 60} s.`;
  if (error.code === "FORBIDDEN") return `You do not have permission${error.required ? ` (${error.required})` : ""}.`;
  return error.message;
};
