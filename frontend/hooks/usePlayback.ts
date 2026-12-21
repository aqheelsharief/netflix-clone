"use client";

import { getApiError } from "@/lib/api/apiError";
import { progressApi } from "@/lib/api/progressApi";
import { streamApi } from "@/lib/api/streamApi";
import { classifyPlaybackError } from "@/lib/billing/playbackBlocked";
import { createQualitySwitcher, loadStoredQuality, mintWithFallback, saveStoredQuality } from "@/lib/billing/qualityMenu";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import type { StreamGrant } from "@/lib/types";
import { useCallback, useEffect, useRef, useState } from "react";

export type PlaybackState =
  | { status: "loading" }
  | { status: "ready"; src: string; startAt: number; quality: number | null; availableQualities: number[]; maxStreams: number | null }
  | { status: "error"; message: string; code?: string };

const storage = () => (typeof window === "undefined" ? null : window.localStorage);

/*
| Everything needed before the first frame: a signed stream URL + where to resume.
| The two requests run in parallel. A failed progress lookup is NOT fatal (we just start at 0);
| a failed token request is (403 restricted / 404 not found / 422 no file / 402 no plan / 409 too many screens...).
| `refresh()` mints a new URL (used on a video error and shortly before the old token expires).
|
| Task 4: every mint carries the remembered quality. If the server refuses it (QUALITY_NOT_ALLOWED) the mint is
| repeated once with no quality and `onNotice` says what we play at. `setQuality()` re-mints (debounced, one mint
| for a burst of clicks); the player keeps its position across the source swap, and a failed switch keeps the old source.
*/
export function usePlayback(
  contentId: string,
  profileId: string | undefined,
  contentType: "movie" | "episode" = "movie",
  options: { onNotice?: (message: string) => void } = {},
) {
  const [state, setState] = useState<PlaybackState>({ status: "loading" });
  const [resumeFrom, setResumeFrom] = useState<number | null>(null);
  const [attemptNo, setAttemptNo] = useState(0);
  const [selectedQuality, setSelectedQuality] = useState<number | null>(null);
  const [switching, setSwitching] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const refreshFailures = useRef(0);
  const committedQuality = useRef<number | null>(null); // the choice the current source was minted with
  const fellBackRef = useRef(false);
  const noticeRef = useRef(options.onNotice);
  noticeRef.current = options.onNotice;

  const schedule = useCallback((ttlSec: number, run: () => void) => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(run, ttlSec * PLAYER_CONFIG.tokenRefreshFraction * 1000);
  }, []);

  // One mint for every caller: carries the quality, falls back once if the plan does not allow it.
  const mint = useCallback(
    async (quality: number | null): Promise<StreamGrant> => {
      const { grant, fellBack } = await mintWithFallback({
        mint: (q) => streamApi.mint({ contentId, profileId, contentType, quality: q }),
        quality,
        isQualityRefused: (e) => classifyPlaybackError(e) === "quality",
      });
      fellBackRef.current = fellBack;
      if (fellBack) {
        committedQuality.current = null;
        saveStoredQuality(storage(), null);
        setSelectedQuality(null);
        if (grant.quality) noticeRef.current?.(`Playing at ${grant.quality}p, the best your plan allows`);
      }
      return grant;
    },
    [contentId, profileId, contentType],
  );

  const toReady = (grant: StreamGrant, startAt: number): PlaybackState => ({
    status: "ready",
    src: grant.url,
    startAt,
    quality: grant.quality ?? null,
    availableQualities: grant.availableQualities ?? [],
    maxStreams: grant.maxStreams ?? null,
  });

  const refresh = useCallback(async () => {
    if (!profileId) return;
    try {
      const grant = await mint(committedQuality.current);
      if (!alive.current) return;
      // startAt 0: the player keeps its own position across a source swap.
      refreshFailures.current = 0;
      setState(toReady(grant, 0));
      schedule(grant.ttlSec, () => void refresh());
    } catch (error) {
      if (!alive.current) return;
      const info = getApiError(error, "Could not refresh the stream");
      // 403 / 404 / 402 / 409 will not fix themselves; anything else gets 3 tries (2 s, 4 s) before the error panel.
      const kind = classifyPlaybackError(error);
      const final =
        refreshFailures.current >= 2 || info.code === "CONTENT_RESTRICTED" || info.code === "NOT_FOUND" || kind === "subscription" || kind === "limit";
      if (final) {
        setState({ status: "error", message: info.message, code: info.code ?? (kind === "subscription" ? "SUBSCRIPTION_REQUIRED" : kind === "limit" ? "STREAM_LIMIT_REACHED" : undefined) });
        return;
      }
      refreshFailures.current += 1;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void refresh(), 2000 * refreshFailures.current);
    }
  }, [mint, profileId, schedule]);

  useEffect(() => {
    alive.current = true;
    if (!profileId) return;
    let cancelled = false;
    setState({ status: "loading" });
    committedQuality.current = loadStoredQuality(storage());
    setSelectedQuality(committedQuality.current);

    (async () => {
      try {
        const [grant, progress] = await Promise.all([
          mint(committedQuality.current),
          progressApi.get(profileId, contentId, contentType).catch(() => null),
        ]);
        if (cancelled) return;
        const resume =
          progress && !progress.completed && progress.positionSec > 0 ? progress.positionSec : 0;
        setResumeFrom(resume > 0 ? resume : null);
        setState(toReady(grant, resume));
        schedule(grant.ttlSec, () => void refresh());
      } catch (error) {
        if (cancelled) return;
        const info = getApiError(error, "Could not start playback");
        const kind = classifyPlaybackError(error);
        setState({ status: "error", message: info.message, code: info.code ?? (kind === "subscription" ? "SUBSCRIPTION_REQUIRED" : undefined) });
      }
    })();

    return () => {
      cancelled = true;
      alive.current = false;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentId, profileId, contentType, attemptNo, schedule, refresh, mint]);

  // Quality switching: a burst of choices is one mint; the old source stays if it fails.
  const switcherRef = useRef<ReturnType<typeof createQualitySwitcher<StreamGrant>> | null>(null);
  useEffect(() => {
    const sw = createQualitySwitcher<StreamGrant>({
      mint: (q) => mint(q),
      apply: (grant, q) => {
        if (!alive.current) return;
        committedQuality.current = fellBackRef.current ? null : q; // a refused choice already reset itself in mint()
        saveStoredQuality(storage(), committedQuality.current);
        setSelectedQuality(committedQuality.current);
        refreshFailures.current = 0;
        setState(toReady(grant, 0));
        schedule(grant.ttlSec, () => void refresh());
      },
      onBusy: setSwitching,
      onFail: () => {
        setSelectedQuality(committedQuality.current); // back to what is really playing
        noticeRef.current?.("Could not switch quality. Staying on the current one.");
      },
    });
    switcherRef.current = sw;
    return () => sw.destroy();
  }, [mint, refresh, schedule]);

  const setQuality = useCallback((q: number | null) => {
    setSelectedQuality(q);
    switcherRef.current?.choose(q);
  }, []);

  const retry = useCallback(() => setAttemptNo((n) => n + 1), []);

  return { state, resumeFrom, refresh, retry, quality: selectedQuality, setQuality, switching };
}
