import axiosInstance from "@/lib/axios";
import type { Entitlement, Subscription } from "@/lib/billing/types";

/*
| Simulated-gateway controls (backend: /api/billing/simulate/*, mounted only in simulated mode outside production).
| Imported ONLY by the dev tools panel, which is rendered only when GET /billing/config says simulateEnabled.
*/
export type SimOutcome = "success" | "failure";
type SimResult = { subscription: Subscription | null; entitlement: Entitlement | null };

const post = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
  const { success: _success, ...rest } = (await axiosInstance.post(`/billing/simulate/${path}`, body)).data;
  return rest as T;
};

export const billingDevApi = {
  simulatePay: (args: { target: "subscription" | "order"; outcome: SimOutcome; webhook?: "now" | "delayed" | "never" }) =>
    post<Record<string, unknown>>("pay", { webhook: "now", ...args }),
  simulateRenewal: (outcome: SimOutcome) => post<SimResult>("renewal", { outcome }),
  simulateCancel: () => post<SimResult>("cancel", {}),
  simulateHalt: () => post<SimResult>("halt", {}),
  simulateAdvance: (days: number) => post<SimResult>("advance", { days }),
};
