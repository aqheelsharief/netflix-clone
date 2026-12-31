"use client";
import { createElement, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import PlaybackBlockedOverlay from "@/components/billing/PlaybackBlockedOverlay";
import QualityMenu from "@/components/billing/QualityMenu";
import { useAuth } from "@/context/Authcontext";
import { useAsyncData } from "@/hooks/useAsyncData";
import { useEntitlement, useBilling } from "@/hooks/useBilling";
import { API_BASE } from "@/lib/api/streamApi";
import { billingApi } from "@/lib/api/billingApi";
import { classifyPlaybackError, getBlockedView, type BlockedButton, type BlockedKind } from "@/lib/billing/playbackBlocked";
import { getQualityMenu } from "@/lib/billing/qualityMenu";
import { createLeaseReleaser, createStreamLease, type StreamLease } from "@/lib/billing/streamLease";
import type { Plan } from "@/lib/billing/types";
import type { usePlayback } from "@/hooks/usePlayback";
import { isFullAdmin } from "@/lib/roles";

type Playback = ReturnType<typeof usePlayback>;

/*
| Everything billing adds to a player page, in one hook (doc 5, 6.3 to 6.5):
|   the stream lease (heartbeat + release), the "blocked" screen over the paused video, and the quality menu.
| Returns props for <VideoPlayer>. `keepLeaseOnExit()` must be called before navigating to the next episode.
*/
export function usePlayerBilling({ playback, profileId, contentId, contentType, onBack }: { playback: Playback; profileId: string | undefined; contentId: string; contentType: "movie" | "episode"; onBack: () => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const { config } = useBilling();
  const entitlement = useEntitlement();
  const isAdmin = isFullAdmin(user?.role);
  const plans = useAsyncData<Plan[]>(() => billingApi.getPlans(), []);

  const [blocked, setBlocked] = useState<BlockedKind | null>(null);
  const leaseRef = useRef<StreamLease | null>(null);
  const keepLease = useRef(false);
  const ready = playback.state.status === "ready";

  // Starts after a successful mint, stops on unmount. Admins hold no lease (D26).
  const intervalMs = (config?.leaseHeartbeatSeconds ?? 30) * 1000;
  useEffect(() => {
    if (!ready || !profileId || isAdmin) return;
    const release = createLeaseReleaser({ fetchFn: (u, i) => fetch(u, i as RequestInit), getToken: () => { try { return localStorage.getItem("token"); } catch { return null; } }, baseUrl: API_BASE });
    const lease = createStreamLease({
      heartbeat: () => billingApi.leaseHeartbeat({ profileId, contentType, contentId }),
      release,
      classify: classifyPlaybackError,
      onBlocked: (kind) => setBlocked(kind),
      onRecovered: () => setBlocked(null),
      intervalMs,
    });
    leaseRef.current = lease;
    lease.start();
    const onHide = () => lease.releaseNow(); // the page is going away: always release
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      lease.stop({ keepLease: keepLease.current });
      leaseRef.current = null;
    };
  }, [ready, profileId, isAdmin, contentId, contentType, intervalMs]);

  const onPlayingChange = useCallback((playing: boolean) => leaseRef.current?.setPlaying(playing), []);

  const onAction = useCallback(
    (id: BlockedButton["id"]) => {
      if (id === "view_plans") router.push("/pricing?reason=watch");
      else if (id === "manage_plan") router.push("/account/billing");
      else if (id === "try_again") leaseRef.current?.retryNow();
      else onBack();
    },
    [router, onBack],
  );

  const s = playback.state;
  const available = s.status === "ready" ? s.availableQualities : [];
  const menu = useMemo(
    () => getQualityMenu({ available, maxQuality: isAdmin ? null : entitlement.maxQuality, selected: playback.quality, plans: plans.data ?? [] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [available.join(","), isAdmin, entitlement.maxQuality, playback.quality, plans.data],
  );

  let overlay: ReactNode = null;
  if (blocked) {
    overlay = createElement(PlaybackBlockedOverlay, { view: getBlockedView(blocked, { maxStreams: entitlement.maxStreams, midPlayback: true }), onAction });
  } else if (playback.switching) {
    overlay = createElement("div", { role: "status", className: "absolute inset-0 z-30 flex items-center justify-center bg-black/60 text-white" }, "Switching quality");
  }

  return {
    playerProps: {
      paused: blocked !== null,
      onPlayingChange,
      overlay,
      controlsExtra: menu ? createElement(QualityMenu, { model: menu, busy: playback.switching, onChoose: playback.setQuality }) : null,
    },
    keepLeaseOnExit: () => {
      keepLease.current = true;
    },
  };
}
