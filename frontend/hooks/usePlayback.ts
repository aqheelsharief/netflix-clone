"use client";

import { getApiError } from "@/lib/api/apiError";
import { progressApi } from "@/lib/api/progressApi";
import { streamApi } from "@/lib/api/streamApi";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import { useCallback, useEffect, useRef, useState } from "react";

export type PlaybackState =
  | { status: "loading" }
  | { status: "ready"; src: string; startAt: number }
  | { status: "error"; message: string; code?: string };

/*
| Everything needed before the first frame: a signed stream URL + where to resume.
| The two requests run in parallel. A failed progress lookup is NOT fatal (we just start at 0);
| a failed token request is (403 restricted / 404 not found / 422 no file...).
| `refresh()` mints a new URL (used on a video error and shortly before the old token expires).
*/
export function usePlayback(contentId: string, profileId: string | undefined, contentType: "movie" | "episode" = "movie") {
  const [state, setState] = useState<PlaybackState>({ status: "loading" });
  const [resumeFrom, setResumeFrom] = useState<number | null>(null);
  const [attemptNo, setAttemptNo] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const refreshFailures = useRef(0);

  const schedule = useCallback((ttlSec: number, run: () => void) => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(run, ttlSec * PLAYER_CONFIG.tokenRefreshFraction * 1000);
  }, []);

  const refresh = useCallback(async () => {
    if (!profileId) return;
    try {
      const grant = await streamApi.mint({ contentId, profileId, contentType });
      if (!alive.current) return;
      // startAt 0: the player keeps its own position across a source swap.
      refreshFailures.current = 0;
      setState({ status: "ready", src: grant.url, startAt: 0 });
      schedule(grant.ttlSec, () => void refresh());
    } catch (error) {
      if (!alive.current) return;
      const info = getApiError(error, "Could not refresh the stream");
      // 403 / 404 will not fix themselves; anything else gets 3 tries (2 s, 4 s) before the error panel.
      const final = refreshFailures.current >= 2 || info.code === "CONTENT_RESTRICTED" || info.code === "NOT_FOUND";
      if (final) {
        setState({ status: "error", message: info.message, code: info.code });
        return;
      }
      refreshFailures.current += 1;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void refresh(), 2000 * refreshFailures.current);
    }
  }, [contentId, profileId, contentType, schedule]);

  useEffect(() => {
    alive.current = true;
    if (!profileId) return;
    let cancelled = false;
    setState({ status: "loading" });

    (async () => {
      try {
        const [grant, progress] = await Promise.all([
          streamApi.mint({ contentId, profileId, contentType }),
          progressApi.get(profileId, contentId, contentType).catch(() => null),
        ]);
        if (cancelled) return;
        const resume =
          progress && !progress.completed && progress.positionSec > 0 ? progress.positionSec : 0;
        setResumeFrom(resume > 0 ? resume : null);
        setState({ status: "ready", src: grant.url, startAt: resume });
        schedule(grant.ttlSec, () => void refresh());
      } catch (error) {
        if (cancelled) return;
        const info = getApiError(error, "Could not start playback");
        setState({ status: "error", message: info.message, code: info.code });
      }
    })();

    return () => {
      cancelled = true;
      alive.current = false;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, [contentId, profileId, contentType, attemptNo, schedule, refresh]);

  const retry = useCallback(() => setAttemptNo((n) => n + 1), []);

  return { state, resumeFrom, refresh, retry };
}
