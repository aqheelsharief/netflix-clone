"use client";

import VideoPlayer from "@/components/VideoPlayer";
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

const FullScreenMessage = ({
  title,
  hint,
  actions,
}: {
  title: string;
  hint?: string;
  actions?: { label: string; onClick: () => void; primary?: boolean }[];
}) => (
  <div className="min-h-screen bg-black flex items-center justify-center px-4">
    <div className="text-center max-w-md">
      <p className="text-white text-xl mb-2">{title}</p>
      {hint && <p className="text-white/60 mb-4">{hint}</p>}
      <div className="flex justify-center gap-4 mt-4">
        {actions?.map((a) => (
          <button
            key={a.label}
            onClick={a.onClick}
            className={
              a.primary
                ? "bg-white text-black font-bold px-6 py-2 rounded-md hover:bg-white/80 transition-colors"
                : "text-red-500 hover:text-red-400 transition-colors font-medium"
            }
          >
            {a.label}
          </button>
        ))}
      </div>
    </div>
  </div>
);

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
        const res = await axiosInstance.get(`/movies/${id}`);
        if (cancelled) return;
        setMovie(res.data.movie ?? null);
        setMovieState(res.data.movie ? "ok" : "missing");
      } catch {
        if (!cancelled) setMovieState("missing");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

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
