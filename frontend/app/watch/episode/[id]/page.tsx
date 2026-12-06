"use client";

import RequireAuth from "@/components/RequireAuth";
import FullScreenMessage from "@/components/series/FullScreenMessage";
import VideoPlayer from "@/components/VideoPlayer";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/Authcontext";
import { useAsyncData } from "@/hooks/useAsyncData";
import { usePlayback } from "@/hooks/usePlayback";
import { useProgressSaver } from "@/hooks/useProgressSaver";
import { progressApi } from "@/lib/api/progressApi";
import { seriesApi } from "@/lib/api/seriesApi";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import { episodeHref } from "@/lib/titles";
import { episodeLabel } from "@/lib/time";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";

function EpisodeWatch({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const { selectedProfile } = useAuth();
  const profileId: string | undefined = selectedProfile?._id;

  // Metadata: title bar, intro window, next episode. The video itself comes from a signed URL (usePlayback).
  const meta = useAsyncData((s) => seriesApi.episode(profileId!, id, s), [profileId, id], { enabled: !!profileId });
  const episode = meta.data?.episode ?? null;

  const { state, resumeFrom, refresh, retry } = usePlayback(id, profileId, "episode");
  const { report, offline } = useProgressSaver({
    profileId,
    contentId: id,
    contentType: "episode",
    onFatal: () => toast.error("Progress can't be saved for this profile any more."),
  });

  const [playerError, setPlayerError] = useState<string | null>(null);
  const recoveries = useRef<number[]>([]);
  const handleStreamError = useCallback(() => {
    const now = Date.now();
    recoveries.current = recoveries.current.filter((t) => now - t < PLAYER_CONFIG.autoRecoveryWindowMs);
    if (recoveries.current.length >= PLAYER_CONFIG.maxAutoRecoveries) {
      setPlayerError("The video could not be played. Check your connection and try again.");
      return;
    }
    recoveries.current.push(now);
    void refresh();
  }, [refresh]);
  const handleRetry = useCallback(() => {
    recoveries.current = [];
    setPlayerError(null);
    retry();
  }, [retry]);
  const handlePlaybackStart = useCallback(() => {
    if (profileId) progressApi.recordView(profileId, id, "episode").catch(() => {});
  }, [profileId, id]);

  const seriesId = episode?.series.id;
  const goBack = useCallback(() => router.push(seriesId ? `/series/${seriesId}` : "/browse"), [router, seriesId]);

  const next = episode?.next ?? null;
  // replace, not push: Back from the next episode should leave the player, not return to a finished episode
  const playNext = useCallback(() => {
    if (next) router.replace(episodeHref(next.id));
  }, [router, next]);
  const nextInfo = useMemo(
    () => (next ? { label: episodeLabel(next.seasonNumber, next.episodeNumber), title: next.title, thumbnail: next.thumbnail } : null),
    [next],
  );
  const intro = useMemo(() => {
    const a = episode?.introStartSec;
    const b = episode?.introEndSec;
    return a != null && b != null && b > a ? { startSec: a, endSec: b } : null;
  }, [episode?.introStartSec, episode?.introEndSec]);

  const notFound = meta.error?.code === "NOT_FOUND" || meta.error?.status === 404 || (state.status === "error" && state.code === "NOT_FOUND");
  const restricted = meta.error?.code === "CONTENT_RESTRICTED" || (state.status === "error" && state.code === "CONTENT_RESTRICTED");

  if (notFound) return <FullScreenMessage title="Episode not found" actions={[{ label: "Back to Browse", onClick: () => router.push("/browse") }]} />;
  if (restricted) {
    return (
      <FullScreenMessage
        title="Not available on this profile"
        hint="Switch to another profile to watch this."
        actions={[{ label: "Switch profile", onClick: () => router.push("/profiles"), primary: true }, { label: "Back to Browse", onClick: () => router.push("/browse") }]}
      />
    );
  }
  if (meta.error || state.status === "error") {
    return (
      <FullScreenMessage
        title="Can't play this right now"
        hint={meta.error?.message ?? (state.status === "error" ? state.message : undefined)}
        actions={[
          { label: "Try again", onClick: () => { meta.reload(); retry(); }, primary: true },
          { label: "Back", onClick: goBack },
        ]}
      />
    );
  }
  if (!episode || state.status !== "ready") {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white/60">Loading episode...</p>
        </div>
      </div>
    );
  }

  return (
    <VideoPlayer
      src={state.src}
      startAt={state.startAt}
      poster={episode.thumbnail}
      title={episode.series.title}
      subtitle={`${episodeLabel(episode.seasonNumber, episode.episodeNumber)} · ${episode.title}`}
      onExit={goBack}
      onTick={report}
      onPlaybackStart={handlePlaybackStart}
      onStreamError={handleStreamError}
      error={playerError}
      onRetry={handleRetry}
      offline={offline}
      resumedFrom={resumeFrom}
      introRange={intro}
      nextEpisode={nextInfo}
      onPlayNext={playNext}
    />
  );
}

export default function WatchEpisodePage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RequireAuth requireProfile>
      {/* key: every episode gets a fresh player + hooks, so the old episode's final save can never be filed under the new id */}
      <EpisodeWatch key={id} id={id} />
    </RequireAuth>
  );
}
