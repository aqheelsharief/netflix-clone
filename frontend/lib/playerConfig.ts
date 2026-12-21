// Every tunable number of the player in one place. (The completion threshold is a SERVER setting:
// PROGRESS_COMPLETE_PERCENT in the backend .env. The browser never decides "completed".)
export const PLAYER_CONFIG = {
  /** Save progress this often while playing. */
  saveIntervalMs: 15_000,
  /** interval / seeked saves are skipped when the position moved less than this since the last acknowledged save. pause / ended / hidden / exit / startover always go through. */
  minDeltaSec: 2,
  /** A burst of seeks (dragging, clicking around) produces ONE save, this long after the last one. */
  seekDebounceMs: 1_000,
  /** Buffering for longer than this counts as a stream error (dead connection, expired token). */
  stallMs: 10_000,
  /** Wait before retry 1, 2, 3...; the last value repeats. */
  retryBackoffMs: [2_000, 5_000, 15_000, 30_000],
  /** Mint a fresh stream URL after this share of its lifetime (seeking after expiry would fail). */
  tokenRefreshFraction: 0.8,
  /** Do not resume if the saved position is this close to the end. */
  resumeEndGuardSec: 5,
  /** Automatic recoveries from a video error within the window below before the error panel shows (Task 4: 2, doc 5 6.4). */
  maxAutoRecoveries: 2,
  autoRecoveryWindowMs: 60_000,
  /** Undo window for "remove from Continue Watching". The server call happens after it. */
  undoRemoveMs: 6_000,
  /** Continue Watching: do not refetch on tab focus more often than this. */
  continueRefetchThrottleMs: 10_000,
} as const;
