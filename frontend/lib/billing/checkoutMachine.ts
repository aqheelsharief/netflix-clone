import type { PollOptions, PollOutcome } from "@/lib/billing/pollUntil";
import type { RazorpayLauncher, RazorpaySuccess } from "@/lib/billing/razorpayLauncher";
import type { BillingConfig, BillingErrorView, Checkout, Entitlement, Me, Subscription, SubscribeResult, UpgradeResult, VerifyPayload, VerifyResult } from "@/lib/billing/types";

/*
| The checkout flow as a plain state machine (no React). One state at a time:
| idle -> creating -> awaiting -> verifying -> (confirming ->) success | delayed
|                        \-> failed -> awaiting (retry) | error
| Success is reached ONLY from a server answer (verify says active, or /me shows the new state).
| The gateway's own success callback only moves to "verifying".
*/
export type CheckoutPhase = "idle" | "creating" | "awaiting" | "verifying" | "confirming" | "success" | "delayed" | "failed" | "error";
export type CheckoutRequest = { kind: "subscribe" | "upgrade"; planCode: string };

export type CheckoutState = {
  phase: CheckoutPhase;
  note: string | null;
  error: BillingErrorView | null;
  amountPaise: number | null;
  /** Only the simulated dialog reads this; a developer-panel request is in flight. */
  simBusy: boolean;
};

export type CheckoutApi = {
  subscribe: (planCode: string) => Promise<SubscribeResult>;
  upgrade: (toPlanCode: string) => Promise<UpgradeResult>;
  verify: (p: VerifyPayload) => Promise<VerifyResult>;
  getMe: () => Promise<Me>;
};
export type SimulateFn = (args: { target: "subscription" | "order"; outcome: "success" | "failure"; webhook: "now" | "delayed" | "never" }) => Promise<Record<string, unknown>>;

export type CheckoutDeps = {
  api: CheckoutApi;
  simulate?: SimulateFn;
  launcher: Pick<RazorpayLauncher, "load" | "open">;
  config: Pick<BillingConfig, "mode">;
  request: CheckoutRequest;
  /** Called with the server's latest state after a success so the app-wide store updates. */
  onSettled: (result: { subscription: Subscription | null; entitlement: Entitlement | null }) => void;
  /** Injected so this file has no runtime imports (like the other pure billing modules): pollUntil and describeBillingError. */
  poll: <T>(fn: () => Promise<T>, options: PollOptions<T>) => Promise<PollOutcome<T>>;
  describeError: (e: unknown) => BillingErrorView;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
};

export const SCRIPT_LOAD_MESSAGE = "Could not load the payment window. Check your connection or an ad blocker, then try again.";
export const DISMISSED_NOTE = "Checkout closed. Nothing was charged.";
const INITIAL: CheckoutState = { phase: "idle", note: null, error: null, amountPaise: null, simBusy: false };

export function createCheckoutMachine(deps: CheckoutDeps) {
  const { api, launcher, config, request, onSettled, poll, describeError } = deps;
  const pollIntervalMs = deps.pollIntervalMs ?? 2000;
  const pollTimeoutMs = deps.pollTimeoutMs ?? 60000; // D52
  let state: CheckoutState = INITIAL;
  let checkout: Checkout | null = null;
  let target: "subscription" | "order" = request.kind === "upgrade" ? "order" : "subscription";
  let targetPlanCode = request.planCode;
  let destroyed = false;
  const abort = new AbortController();
  const listeners = new Set<() => void>();

  const set = (patch: Partial<CheckoutState>) => {
    if (destroyed) return;
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const fail = (e: unknown) => set({ phase: "error", error: describeError(e), note: null, simBusy: false });

  const settle = (subscription: Subscription | null, entitlement: Entitlement | null) => {
    set({ phase: "success", note: null, simBusy: false });
    onSettled({ subscription, entitlement });
  };

  const matches = (me: Me) =>
    request.kind === "upgrade"
      ? me.plan?.code === targetPlanCode && me.subscription?.status === "active"
      : me.subscription?.status === "active";

  const confirm = async () => {
    set({ phase: "confirming" });
    const out = await poll(() => api.getMe(), { intervalMs: pollIntervalMs, timeoutMs: pollTimeoutMs, signal: abort.signal, isDone: matches });
    if (out.aborted || destroyed) return;
    if (out.done && out.result) return settle(out.result.subscription, out.result.entitlement);
    set({ phase: "delayed" });
  };

  const verify = async (r: RazorpaySuccess) => {
    set({ phase: "verifying", simBusy: false });
    // The three fields go to the verify call unchanged, and nowhere else.
    const payload: VerifyPayload =
      target === "subscription"
        ? { kind: "subscription", razorpay_payment_id: r.razorpay_payment_id, razorpay_subscription_id: String(r.razorpay_subscription_id), razorpay_signature: r.razorpay_signature }
        : { kind: "order", razorpay_order_id: String(r.razorpay_order_id), razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature };
    let result: VerifyResult;
    try {
      result = await api.verify(payload);
    } catch (e) {
      return fail(e);
    }
    if (destroyed) return;
    const planOk = request.kind !== "upgrade" || result.subscription?.planCode === targetPlanCode;
    if (result.status === "active" && planOk) return settle(result.subscription, result.entitlement);
    await confirm();
  };

  const openWindow = () => {
    if (!checkout) return set({ phase: "idle" });
    set({ phase: "awaiting", note: null, error: null });
    if (checkout.mode !== "razorpay") return; // the simulated dialog drives the rest
    try {
      launcher.open(checkout, {
        onSuccess: (r) => void verify(r),
        onFailed: () => state.phase === "awaiting" && set({ phase: "failed" }),
        onDismiss: () => state.phase === "awaiting" && set({ phase: "idle", note: DISMISSED_NOTE }),
      });
    } catch {
      set({ phase: "idle", note: SCRIPT_LOAD_MESSAGE });
    }
  };

  return {
    getState: () => state,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },

    /** Pay button. Ignored unless idle, so a double click makes exactly one subscribe call. */
    async pay() {
      if (state.phase !== "idle") return;
      set({ phase: "creating", note: null, error: null });
      if (config.mode === "razorpay") {
        try {
          await launcher.load();
        } catch {
          return set({ phase: "idle", note: SCRIPT_LOAD_MESSAGE }); // nothing was created yet
        }
      }
      if (destroyed) return;
      try {
        if (request.kind === "upgrade") {
          const r = await api.upgrade(request.planCode);
          checkout = r.checkout;
          targetPlanCode = r.toPlanCode;
          set({ amountPaise: r.amountPaise });
        } else {
          const r = await api.subscribe(request.planCode);
          checkout = r.checkout;
          set({ amountPaise: r.checkout.amountPaise });
        }
      } catch (e) {
        return fail(e);
      }
      if (destroyed) return;
      target = checkout.orderId && request.kind === "upgrade" ? "order" : checkout.subscriptionId ? "subscription" : "order";
      openWindow();
    },

    /** "Try again" after a failed payment: same checkout, no new subscription. */
    retry() {
      if (state.phase === "failed") return openWindow();
      if (state.phase === "error") return set({ phase: checkout ? "failed" : "idle", error: null });
    },

    /** Simulated dialog buttons. */
    async simulate(outcome: "success" | "failure", webhook: "now" | "delayed" | "never" = "now") {
      if (state.phase !== "awaiting" || state.simBusy || !deps.simulate) return;
      set({ simBusy: true });
      let res: Record<string, unknown>;
      try {
        res = await deps.simulate({ target, outcome, webhook });
      } catch (e) {
        return fail(e);
      }
      if (state.phase !== "awaiting") return;
      const fields = res.result as RazorpaySuccess | undefined;
      if (outcome === "success" && fields) return void verify(fields);
      set({ phase: "failed", simBusy: false });
    },

    /** The simulated dialog was closed without paying. */
    dismissAwaiting() {
      if (state.phase === "awaiting") set({ phase: "idle", note: DISMISSED_NOTE, simBusy: false });
    },

    /** Closing is refused while a request or confirmation is running. */
    canClose: () => !["creating", "verifying", "confirming"].includes(state.phase) && !state.simBusy,

    destroy() {
      destroyed = true;
      abort.abort();
      listeners.clear();
    },
  };
}
export type CheckoutMachine = ReturnType<typeof createCheckoutMachine>;
