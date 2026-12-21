import type { BillingErrorView, Plan, Subscription, UpgradeQuote } from "./types";

/*
| The change-plan dialog as a small state machine (doc 5, 4.4). Upgrade: choose -> quoting -> quote, then the
| caller opens checkout. Downgrade: choose -> confirm_downgrade -> submitting -> done.
| The quote is a preview only; it never creates anything. Confirm calls the API at most once.
*/
export type PlanChangeStep = "choose" | "quoting" | "quote" | "confirm_downgrade" | "submitting" | "done" | "error";
export type PlanChangeState = { step: PlanChangeStep; plan: Plan | null; direction: "upgrade" | "downgrade" | null; quote: UpgradeQuote | null; error: BillingErrorView | null };

const INITIAL: PlanChangeState = { step: "choose", plan: null, direction: null, quote: null, error: null };

export function createPlanChangeFlow(deps: {
  api: { getUpgradeQuote: (code: string) => Promise<UpgradeQuote>; downgrade: (code: string) => Promise<{ subscription: Subscription }> };
  describeError: (e: unknown) => BillingErrorView;
  onDowngraded: (r: { subscription: Subscription }) => void;
}) {
  let state: PlanChangeState = INITIAL;
  let seq = 0;
  let destroyed = false;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PlanChangeState>) => {
    if (destroyed) return;
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };

  return {
    getState: () => state,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },

    async select(plan: Plan, direction: "upgrade" | "downgrade") {
      if (state.step !== "choose") return;
      const mine = ++seq;
      if (direction === "downgrade") return set({ step: "confirm_downgrade", plan, direction, quote: null, error: null });
      set({ step: "quoting", plan, direction, quote: null, error: null });
      try {
        const quote = await deps.api.getUpgradeQuote(plan.code);
        if (mine === seq) set({ step: "quote", quote });
      } catch (e) {
        if (mine === seq) set({ step: "error", error: deps.describeError(e) });
      }
    },

    /** Back to the list. Ignored while a request runs (the dialog cannot be left mid-request). */
    back() {
      if (state.step === "quoting" || state.step === "submitting") return;
      seq++;
      set({ ...INITIAL });
    },

    async confirmDowngrade() {
      if (state.step !== "confirm_downgrade" || !state.plan) return;
      const code = state.plan.code;
      set({ step: "submitting" });
      try {
        const r = await deps.api.downgrade(code);
        set({ step: "done" });
        deps.onDowngraded(r);
      } catch (e) {
        set({ step: "error", error: deps.describeError(e) });
      }
    },

    canClose: () => state.step !== "quoting" && state.step !== "submitting",
    destroy() {
      destroyed = true;
      listeners.clear();
    },
  };
}
export type PlanChangeFlow = ReturnType<typeof createPlanChangeFlow>;
