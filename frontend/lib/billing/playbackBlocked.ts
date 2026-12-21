/*
| Which "blocked" screen a failed mint or heartbeat leads to (doc 5, 6.2). Pure.
| 402 SUBSCRIPTION_REQUIRED -> subscribe; 409 STREAM_LIMIT_REACHED -> limit; 403 QUALITY_NOT_ALLOWED -> quality (silent retry).
*/
export type BlockedKind = "subscription" | "limit";
export type PlaybackErrorKind = BlockedKind | "quality" | "other";
export type BlockedButton = { id: "view_plans" | "try_again" | "manage_plan" | "back"; label: string };
export type BlockedView = { kind: BlockedKind; title: string; message: string; buttons: BlockedButton[] };

type E = { response?: { status?: number; data?: { code?: unknown } }; status?: number; code?: unknown };

export function classifyPlaybackError(error: unknown): PlaybackErrorKind {
  const e = (error ?? {}) as E;
  const status = e.response?.status ?? e.status;
  const raw = e.response?.data?.code ?? e.code;
  const code = typeof raw === "string" ? raw : null;
  if (code === "SUBSCRIPTION_REQUIRED" || status === 402) return "subscription";
  if (code === "STREAM_LIMIT_REACHED") return "limit";
  if (code === "QUALITY_NOT_ALLOWED") return "quality";
  return "other";
}

export function getBlockedView(kind: BlockedKind, { maxStreams, midPlayback = false }: { maxStreams?: number | null; midPlayback?: boolean } = {}): BlockedView {
  if (kind === "subscription") {
    return {
      kind,
      title: midPlayback ? "Your subscription has ended" : "Subscribe to watch",
      message: midPlayback ? "Playback was paused. Pick a plan to keep watching." : "Pick a plan to start streaming.",
      // Try again is deliberate: someone who subscribed in another tab can resume without leaving the player.
      buttons: [{ id: "view_plans", label: "View plans" }, { id: "try_again", label: "Try again" }, { id: "back", label: "Back" }],
    };
  }
  const n = maxStreams && maxStreams > 0 ? String(maxStreams) : "a limited number of screens";
  return {
    kind,
    title: "Too many screens",
    message: `Too many screens. Your plan allows ${n} at once.`,
    buttons: [{ id: "try_again", label: "Try again" }, { id: "manage_plan", label: "Manage plan" }, { id: "back", label: "Back" }],
  };
}
