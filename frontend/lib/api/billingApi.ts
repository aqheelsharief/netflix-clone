import axiosInstance from "@/lib/axios";
import type {
  BillingConfig, LeaseHeartbeat, LeaseTarget, Me, PaymentsPage, Plan, Receipt, StreamsOverview, SubscribeResult,
  Subscription, UpgradeQuote, UpgradeResult, VerifyPayload, VerifyResult,
} from "@/lib/billing/types";

/*
| One function per billing endpoint. Each returns the data from the response (without the `success` flag) and
| throws the axios error unchanged, so callers can read error.response.data.code (see lib/billing/billingErrors.ts).
| The simulate endpoints are NOT here: they live in billingDevApi.ts so no user-facing screen can reach them.
*/
const data = async <T>(request: Promise<{ data: Record<string, unknown> }>): Promise<T> => {
  const { success: _success, ...rest } = (await request).data;
  return rest as T;
};

let configPromise: Promise<BillingConfig> | null = null;

export const billingApi = {
  /** Fetched once per page load and cached; a failure is not cached. */
  getConfig: (): Promise<BillingConfig> => {
    if (!configPromise) {
      configPromise = data<{ config: BillingConfig }>(axiosInstance.get("/billing/config")).then((r) => r.config);
      configPromise.catch(() => {
        configPromise = null;
      });
    }
    return configPromise;
  },

  getPlans: async (): Promise<Plan[]> => (await data<{ plans: Plan[] }>(axiosInstance.get("/billing/plans"))).plans,
  getMe: (): Promise<Me> => data<Me>(axiosInstance.get("/billing/me")),

  subscribe: (planCode: string): Promise<SubscribeResult> => data(axiosInstance.post("/billing/subscribe", { planCode })),
  verify: (payload: VerifyPayload): Promise<VerifyResult> => data(axiosInstance.post("/billing/verify", payload)),

  cancel: (): Promise<{ subscription: Subscription }> => data(axiosInstance.post("/billing/cancel", {})),
  undoCancel: (): Promise<{ subscription: Subscription }> => data(axiosInstance.post("/billing/undo-cancel", {})),

  getUpgradeQuote: (toPlanCode: string): Promise<UpgradeQuote> => data(axiosInstance.get("/billing/upgrade-quote", { params: { toPlanCode } })),
  upgrade: (toPlanCode: string): Promise<UpgradeResult> => data(axiosInstance.post("/billing/upgrade", { toPlanCode })),
  downgrade: (toPlanCode: string): Promise<{ subscription: Subscription }> => data(axiosInstance.post("/billing/downgrade", { toPlanCode })),
  cancelDowngrade: (): Promise<{ subscription: Subscription }> => data(axiosInstance.delete("/billing/downgrade")),

  getPayments: ({ page = 1, limit = 10 }: { page?: number; limit?: number } = {}, signal?: AbortSignal): Promise<PaymentsPage> =>
    data(axiosInstance.get("/billing/payments", { params: { page, limit }, signal })),
  getReceipt: async (paymentId: string, signal?: AbortSignal): Promise<Receipt> =>
    (await data<{ receipt: Receipt }>(axiosInstance.get(`/billing/payments/${encodeURIComponent(paymentId)}/receipt`, { signal }))).receipt,
  getStreams: (signal?: AbortSignal): Promise<StreamsOverview> => data(axiosInstance.get("/billing/streams", { signal })),

  /** Keeps a stream slot. Also re-admits a lease that expired while a tab slept (the ids say which title). */
  leaseHeartbeat: (target: LeaseTarget): Promise<LeaseHeartbeat> => data(axiosInstance.post("/stream/lease/heartbeat", target)),
  /** Best effort; the server answers 204 whether or not a lease existed. */
  leaseRelease: async (): Promise<void> => {
    await axiosInstance.post("/stream/lease/release", {});
  },
};
