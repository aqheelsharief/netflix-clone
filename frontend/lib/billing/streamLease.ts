import type { BlockedKind, PlaybackErrorKind } from "./playbackBlocked";

/*
| Keeps the stream slot while a title plays (doc 5, 6.3). Framework-free.
|  - chained setTimeout (never setInterval), one heartbeat in flight at most
|  - while paused it keeps beating for `pausedGraceMs` (5 min), then goes quiet
|  - resume (or Try again) sends one heartbeat immediately: that re-admits an expired slot
|  - 402 / 409: pause the player and show the matching screen; anything else is ignored until the next tick
|  - release is best effort and happens at most once; `keepLease` skips it (next episode: the next mint replaces the lease)
*/
export type LeaseDeps = {
  heartbeat: () => Promise<unknown>;
  release: () => void;
  classify: (error: unknown) => PlaybackErrorKind;
  onBlocked: (kind: BlockedKind) => void;
  onRecovered?: () => void;
  intervalMs?: number;
  pausedGraceMs?: number;
  now?: () => number;
};

export function createStreamLease(deps: LeaseDeps) {
  const intervalMs = deps.intervalMs ?? 30_000;
  const pausedGraceMs = deps.pausedGraceMs ?? 5 * 60_000;
  const now = deps.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let playing = true;
  let pausedSince: number | null = null;
  let inFlight = false;
  let blocked = false;
  let released = false;

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const schedule = () => {
    clear();
    if (running && !blocked) timer = setTimeout(() => void beat(false), intervalMs);
  };

  async function beat(immediate: boolean) {
    timer = null;
    if (!running || inFlight) return immediate ? undefined : schedule();
    if (!playing && pausedSince !== null && now() - pausedSince > pausedGraceMs) return; // quiet until playback resumes
    inFlight = true;
    try {
      await deps.heartbeat();
      if (blocked) {
        blocked = false;
        deps.onRecovered?.();
      }
    } catch (e) {
      const kind = deps.classify(e);
      if (kind === "subscription" || kind === "limit") {
        blocked = true;
        deps.onBlocked(kind);
      } // network error, 5xx, anything else: try again next tick
    } finally {
      inFlight = false;
    }
    schedule();
  }

  return {
    /** Call after a successful mint. The mint itself created the lease, so the first beat is one interval away. */
    start() {
      if (running) return;
      running = true;
      released = false;
      schedule();
    },
    setPlaying(next: boolean) {
      if (next === playing) return;
      playing = next;
      if (!next) {
        pausedSince = now();
        return;
      }
      pausedSince = null;
      if (running && !blocked) {
        clear();
        void beat(true); // resume: one beat right away, and the schedule restarts if it had gone quiet
      }
    },
    /** "Try again" on the blocked screen: one beat now. onRecovered fires if it goes through. */
    retryNow() {
      if (!running) return;
      clear();
      void beat(true);
    },
    stop({ keepLease = false }: { keepLease?: boolean } = {}) {
      running = false;
      clear();
      if (!keepLease && !released) {
        released = true;
        deps.release();
      }
    },
    /** pagehide: always release, even when keepLease was requested (the page is going away). */
    releaseNow() {
      if (released) return;
      released = true;
      deps.release();
    },
  };
}
export type StreamLease = ReturnType<typeof createStreamLease>;

/*
| POST /stream/lease/release with fetch keepalive (sendBeacon cannot carry the Authorization header).
| Best effort: the server frees the slot after 75 s anyway, so every failure is swallowed.
*/
export function createLeaseReleaser(deps: { fetchFn: (url: string, init: Record<string, unknown>) => Promise<unknown>; getToken: () => string | null; baseUrl: string }) {
  return () => {
    try {
      const token = deps.getToken();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      void Promise.resolve(deps.fetchFn(`${deps.baseUrl}/stream/lease/release`, { method: "POST", keepalive: true, headers, body: "{}" })).catch(() => {});
    } catch {
      /* best effort */
    }
  };
}
