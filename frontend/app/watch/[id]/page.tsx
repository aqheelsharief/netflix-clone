"use client";

import VideoPlayer from "@/components/VideoPlayer";
import FullScreenMessage from "@/components/series/FullScreenMessage";
import RequireAuth from "@/components/RequireAuth";
import { useAuth } from "@/context/Authcontext";
import { usePlayback } from "@/hooks/usePlayback";
import { usePlayerBilling } from "@/hooks/usePlayerBilling";
import { useEntitlement } from "@/hooks/useBilling";
import { PlaybackBlockedScreen } from "@/components/billing/PlaybackBlockedOverlay";
import { getBlockedView } from "@/lib/billing/playbackBlocked";
import { createRecoveryLimiter } from "@/lib/billing/qualityMenu";
import { useProgressSaver } from "@/hooks/useProgressSaver";
import { progressApi } from "@/lib/api/progressApi";
import axiosInstance from "@/lib/axios";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import { useToast } from "@/components/ui/Toast";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

type WatchMovie = { _id: string; title: string; backdrop?: string };

const WatchPage = () => {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const { selectedProfile } = useAuth();
  const profileId: string | undefined = selectedProfile?._id;

  const [movie, setMovie] = useState<WatchMovie | null>(null);
  const [movieState, setMovieState] = useState<"loading" | "ok" | "missing">("loading");

  // Only metadata for the title bar. The video itself comes from a signed stream URL (usePlayback).
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await axiosInstance.get(`/movies/${id}`, { params: { profileId } });
        if (cancelled) return;
        setMovie(res.data.movie ?? null);
        setMovieState(res.data.movie ? "ok" : "missing");
      } catch (error) {
        // 403 = above this profile's limit: let the playback check show "Not available on this profile".
        const restricted = (error as { response?: { status?: number } }).response?.status === 403;
        if (!cancelled) setMovieState(restricted ? "ok" : "missing");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, profileId]);

  const toast = useToast();
  const playback = usePlayback(id, profileId, "movie", { onNotice: (m) => toast.info(m) });
  const { state, resumeFrom, refresh, retry } = playback;
  const { maxStreams } = useEntitlement();
  const { report, offline } = useProgressSaver({
    profileId,
    contentId: id,
    onFatal: () => toast.error("Progress can't be saved for this profile any more."),
  });

  // Video errors: first try a fresh token (the usual cause), then show the error panel.
  const [playerError, setPlayerError] = useState<string | null>(null);
  const limiter = useRef(createRecoveryLimiter({ max: PLAYER_CONFIG.maxAutoRecoveries, windowMs: PLAYER_CONFIG.autoRecoveryWindowMs })).current;
  const handleStreamError = useCallback(() => {
    // A media error cannot say why (the browser hides the status code): re-mint, which also renews the lease and shows 402/409 if that is the cause.
    if (!limiter.allow()) {
      setPlayerError("The video could not be played. Check your connection and try again.");
      return;
    }
    void refresh();
  }, [refresh, limiter]);

  const handleRetry = useCallback(() => {
    limiter.reset();
    setPlayerError(null);
    retry();
  }, [retry]);

  const handlePlaybackStart = useCallback(() => {
    if (profileId) progressApi.recordView(profileId, id).catch(() => {});
  }, [profileId, id]);

  const goBack = useCallback(() => router.push("/browse"), [router]);
  const billing = usePlayerBilling({ playback, profileId, contentId: id, contentType: "movie", onBack: goBack });

  if (movieState === "loading" || state.status === "loading") {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white/60">Loading movie...</p>
        </div>
      </div>
    );
  }

  if (movieState === "missing" || (state.status === "error" && state.code === "NOT_FOUND")) {
    return (
      <FullScreenMessage
        title="Movie not found"
        actions={[{ label: "Back to Browse", onClick: goBack }]}
      />
    );
  }

  if (state.status === "error" && (state.code === "SUBSCRIPTION_REQUIRED" || state.code === "STREAM_LIMIT_REACHED")) {
    const kind = state.code === "SUBSCRIPTION_REQUIRED" ? "subscription" : "limit";
    return <PlaybackBlockedScreen view={getBlockedView(kind, { maxStreams })} onRetry={retry} onBack={goBack} />;
  }

  if (state.status === "error") {
    const restricted = state.code === "CONTENT_RESTRICTED";
    return (
      <FullScreenMessage
        title={restricted ? "Not available on this profile" : "Can't play this right now"}
        hint={state.message}
        actions={[
          ...(restricted ? [] : [{ label: "Try again", onClick: retry, primary: true }]),
          { label: "Back to Browse", onClick: goBack },
        ]}
      />
    );
  }

  if (state.status !== "ready") return null;

  return (
    <VideoPlayer
      src={state.src}
      startAt={state.startAt}
      poster={movie?.backdrop ?? ""}
      title={movie?.title ?? ""}
      onExit={goBack}
      onTick={report}
      onPlaybackStart={handlePlaybackStart}
      onStreamError={handleStreamError}
      error={playerError}
      onRetry={handleRetry}
      offline={offline}
      resumedFrom={resumeFrom}
      {...billing.playerProps}
    />
  );
};

const page = () => (
  <RequireAuth requireProfile>
    <WatchPage />
  </RequireAuth>
);

export default page;
