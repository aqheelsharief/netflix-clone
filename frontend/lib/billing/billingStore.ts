import type { BillingConfig, Entitlement, Me, Subscription } from "./types";

/*
| Framework-free state for billing: one object that holds config + /me, with load, refresh, clear and polling.
| React only subscribes to it (context/BillingContext.tsx), so all the rules live here and are tested with node --test.
|
| Rules: no call is made until start() (the provider starts it only for a logged-in user); stop() ends everything and
| a response that arrives after stop() or a newer start() is thrown away (an old user's data never shows for the next);
| refresh calls never overlap; a focus refresh happens at most once per 30 s; nothing here stores payment details or tokens.
*/

export type BillingStatus = "idle" | "loading" | "ready" | "error";

export type BillingState = {
  config: BillingConfig | null;
  me: Me | null;
  status: BillingStatus;
  error: unknown;
};

export type BillingApiForStore = {
  getConfig: () => Promise<BillingConfig>;
  getMe: () => Promise<Me>;
};

export type MutationResult = { subscription?: Subscription | null; entitlement?: Entitlement | null } | null | undefined;

export type EntitlementView = {
  allowed: boolean;
  inGrace: boolean;
  planCode: string | null;
  maxStreams: number;
  maxQuality: number | null;
  accessEndsAt: string | null;
  loading: boolean;
};

const FOCUS_MIN_GAP_MS = 30_000;

const INITIAL: BillingState = { config: null, me: null, status: "idle", error: null };

/** The only place that turns /me into "can this user stream". Components never re-derive it. */
export function selectEntitlement(state: Pick<BillingState, "me" | "status">): EntitlementView {
  const e = state.me?.entitlement;
  const loading = state.me === null && (state.status === "idle" || state.status === "loading");
  return {
    allowed: Boolean(e?.allowed),
    inGrace: Boolean(e?.inGrace),
    planCode: e?.planCode ?? null,
    maxStreams: e?.maxStreams ?? 0,
    maxQuality: e?.maxQuality ?? null,
    accessEndsAt: e?.accessEndsAt ?? null,
    loading,
  };
}

export function createBillingStore(deps: { api: BillingApiForStore; now?: () => number }) {
  const { api, now = Date.now } = deps;

  let state: BillingState = INITIAL;
  const listeners = new Set<() => void>();
  let generation = 0; // bumped by stop(): answers from an older generation are ignored
  let running = false;
  let inFlight: Promise<void> | null = null;
  let lastRefreshAt = 0;

  const set = (patch: Partial<BillingState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };

  let loadSeq = 0; // the newest load wins; an older answer that arrives late is dropped

  // force = true starts a fresh call even if one is running (after a mutation the running one may carry old data).
  const loadMe = (force = false): Promise<void> => {
    if (!running) return Promise.resolve();
    if (inFlight && !force) return inFlight;
    const gen = generation;
    const seq = ++loadSeq;
    lastRefreshAt = now();
    const run: Promise<void> = (async () => {
      try {
        const me = await api.getMe();
        if (gen !== generation || seq !== loadSeq) return;
        set({ me, status: "ready", error: null });
      } catch (error) {
        if (gen !== generation || seq !== loadSeq) return;
        // Keep the last good /me on screen; only the status says something is wrong.
        set({ status: "error", error });
      }
    })().finally(() => {
      if (inFlight === run) inFlight = null;
    });
    inFlight = run;
    return run;
  };

  const loadConfig = async () => {
    const gen = generation;
    try {
      const config = await api.getConfig();
      if (gen === generation) set({ config });
    } catch {
      /* config failing is not fatal for /me; screens that need it ask again */
    }
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => state,

    /** Begin for a logged-in user: loads config and /me. Calling it twice does nothing the second time. */
    async start() {
      if (running) return;
      running = true;
      set({ status: "loading", error: null });
      await Promise.all([loadConfig(), loadMe()]);
    },

    /** Logout or account switch: forget everything about the user and ignore answers still on the way. */
    stop() {
      running = false;
      generation += 1;
      inFlight = null;
      lastRefreshAt = 0;
      state = { ...INITIAL, config: state.config }; // config is public, keep it
      listeners.forEach((l) => l());
    },

    /** Reload /me now. Shares the call that is already running. */
    refresh: () => loadMe(),

    /*
    | After a billing mutation: show what the response already says right away (e.g. cancelAtPeriodEnd),
    | then reload /me so plan, pending plan and entitlement are the server's truth.
    */
    async applyMutation(result?: MutationResult) {
      if (!running) return;
      if (result?.subscription !== undefined && state.me) {
        const entitlement = result.entitlement !== undefined ? result.entitlement : state.me.entitlement;
        set({ me: { ...state.me, subscription: result.subscription, entitlement } });
      }
      await loadMe(true); // a call that started before the mutation may carry old data
    },

    /** Tab regained focus. */
    async onFocus() {
      if (!running) return;
      if (now() - lastRefreshAt < FOCUS_MIN_GAP_MS) return;
      await loadMe();
    },

    /** While the dashboard is open: reload every `ms`. Returns the function that stops it. */
    startPolling(ms = 60_000) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let alive = true;
      const tick = () => {
        timer = setTimeout(async () => {
          if (!alive) return;
          await loadMe();
          if (alive) tick();
        }, ms);
      };
      tick();
      return () => {
        alive = false;
        if (timer) clearTimeout(timer);
      };
    },
  };
}

export type BillingStore = ReturnType<typeof createBillingStore>;
