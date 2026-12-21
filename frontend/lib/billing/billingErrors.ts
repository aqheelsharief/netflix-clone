import type { BillingErrorView } from "./types";

type ErrorContext = { maxStreams?: number | null };

const TRY_AGAIN = { label: "Try again", href: null };

const BY_CODE: Record<string, (ctx: ErrorContext, serverMessage: string) => BillingErrorView> = {
  SUBSCRIPTION_REQUIRED: () => ({ title: "Subscribe to watch", message: "Pick a plan to start streaming.", action: { label: "View plans", href: "/pricing" } }),
  STREAM_LIMIT_REACHED: (ctx) => ({
    title: "Too many screens",
    message: `Your plan allows ${ctx.maxStreams && ctx.maxStreams > 0 ? ctx.maxStreams : "a limited number of screens"} at once. Stop another stream or upgrade.`,
    action: { label: "Manage plan", href: "/account/billing" },
  }),
  QUALITY_NOT_ALLOWED: () => ({ title: "Quality not in your plan", message: "That quality needs a higher plan.", action: { label: "Compare plans", href: "/pricing" } }),
  SUBSCRIPTION_ALREADY_ACTIVE: () => ({ title: "You already have a plan", message: "Manage it from your billing page.", action: { label: "Go to billing", href: "/account/billing" } }),
  PLAN_NOT_FOUND: () => ({ title: "Plan unavailable", message: "That plan is no longer offered. Refresh to see current plans.", action: { label: "Refresh", href: null } }),
  NO_ACTIVE_SUBSCRIPTION: () => ({ title: "No active subscription", message: "There is nothing to change.", action: { label: "View plans", href: "/pricing" } }),
  // Written by our own backend, never by the gateway, so it is the one server text we show.
  INVALID_PLAN_CHANGE: (_ctx, serverMessage) => ({ title: "Can't make that change", message: serverMessage || "That change is not possible right now.", action: null }),
  PAYMENT_SIGNATURE_INVALID: () => ({
    title: "We could not confirm that payment",
    message: "If you were charged it will appear within a few minutes. Check your billing page or email.",
    action: { label: "Go to billing", href: "/account/billing" },
  }),
  PAYMENT_PROVIDER_ERROR: () => ({ title: "Payment service unavailable", message: "Nothing was charged. Try again in a moment.", action: TRY_AGAIN }),
};

const TOO_MANY: BillingErrorView = { title: "Slow down", message: "Too many attempts. Wait a minute and try again.", action: null };
const OFFLINE: BillingErrorView = { title: "You are offline", message: "Check your connection and try again.", action: { label: "Retry", href: null } };
const GENERIC: BillingErrorView = { title: "Something went wrong", message: "Try again. If it keeps happening, contact support.", action: TRY_AGAIN };

type AxiosLike = {
  response?: { status?: number; data?: { code?: unknown; message?: unknown } };
  request?: unknown;
  code?: unknown;
  message?: unknown;
};

/** The error code the server sent, or null. */
export function getErrorCode(error: unknown): string | null {
  const code = (error as AxiosLike)?.response?.data?.code;
  return typeof code === "string" ? code : null;
}

/** The player handles STREAM_LEASE_EXPIRED itself; it is never shown to the user. */
export function isSilentCode(error: unknown): boolean {
  return getErrorCode(error) === "STREAM_LEASE_EXPIRED";
}

/*
| Every billing and playback failure goes through here. Returns the app's own words:
| never a gateway string, never an id or a capitalised code. action.href null means "retry in place".
*/
export function describeBillingError(error: unknown, ctx: ErrorContext = {}): BillingErrorView {
  const e = (error ?? {}) as AxiosLike;
  const status = e.response?.status;
  if (status === 429) return TOO_MANY;

  const code = getErrorCode(error);
  if (code && BY_CODE[code]) {
    const serverMessage = typeof e.response?.data?.message === "string" ? e.response.data.message : "";
    return BY_CODE[code](ctx, serverMessage);
  }

  const noResponse = !e.response && (e.request !== undefined || e.code === "ERR_NETWORK" || e.code === "ECONNABORTED" || e.message === "Network Error");
  if (noResponse) return OFFLINE;
  return GENERIC;
}
