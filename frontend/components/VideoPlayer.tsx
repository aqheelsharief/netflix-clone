"use client";

import { useRef, useState, useEffect, useCallback, type ReactNode } from "react";
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Volume1,
  Maximize,
  Minimize,
  SkipBack,
  SkipForward,
  Rewind,
  FastForward,
  Settings,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import OfflineBanner from "@/components/OfflineBanner";
import ResumeToast from "@/components/ResumeToast";
import NextEpisodeOverlay, { type NextEpisodeInfo } from "@/components/series/NextEpisodeOverlay";

export type PlayerTickReason = "interval" | "pause" | "seeked" | "ended" | "hidden" | "exit" | "startover";

type VideoPlayerProps = {
  src: string;
  poster: string;
  title: string;
  onExit: () => void;
  /** Where to start (seconds). Applied once, when the first source loads. */
  startAt?: number;
  /** Position reports for the progress saver. */
  onTick?: (snapshot: { positionSec: number; durationSec: number }, reason: PlayerTickReason) => void;
  /** Fired once, when the first frame really plays. */
  onPlaybackStart?: () => void;
  /** The <video> failed (expired token, network, bad range). The parent should mint a fresh src. */
  onStreamError?: () => void;
  /** Fatal error to show instead of the picture. */
  error?: string | null;
  onRetry?: () => void;
  /** Shown while the connection to the progress API is down. */
  offline?: boolean;
  /** "Resumed from 12:34" toast text, with a Start over button. */
  resumedFrom?: number | null;
  /** Second line under the title (episodes: "S1:E3 · Episode title"). */
  subtitle?: string;
  /** Episodes only. While the position is inside [startSec, endSec) a "Skip intro" button shows. */
  introRange?: { startSec: number; endSec: number } | null;
  /** Episodes only. When the video ends, an overlay offers (and after a countdown starts) the next episode. */
  nextEpisode?: NextEpisodeInfo | null;
  onPlayNext?: () => void;
  /** Task 4. True pauses the video (a billing screen is up); going back to false resumes if it was playing. */
  paused?: boolean;
  /** Task 4. Tells the lease whether the video is playing (it keeps the stream slot while paused for up to 5 minutes). */
  onPlayingChange?: (playing: boolean) => void;
  /** Task 4. Extra control in the bottom bar (the quality menu). */
  controlsExtra?: ReactNode;
  /** Task 4. A full-cover screen above the player (blocked, switching quality). */
  overlay?: ReactNode;
};

export function formatTime(seconds: number): string {
  if (!isFinite(seconds)) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function VideoPlayer({
  src,
  poster,
  title,
  onExit,
  startAt = 0,
  onTick,
  onPlaybackStart,
  onStreamError,
  error = null,
  onRetry,
  offline = false,
  resumedFrom = null,
  subtitle,
  introRange = null,
  nextEpisode = null,
  onPlayNext,
  paused = false,
  onPlayingChange,
  controlsExtra,
  overlay,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [resumeToast, setResumeToast] = useState(resumedFrom);
  const [ended, setEnded] = useState(false);
  const hideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Callbacks and values the long-lived listeners read, so the listeners never go stale.
  const onTickRef = useRef(onTick);
  const onStartRef = useRef(onPlaybackStart);
  const onErrorRef = useRef(onStreamError);
  onTickRef.current = onTick;
  onStartRef.current = onPlaybackStart;
  onErrorRef.current = onStreamError;

  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;

  const lastTimeRef = useRef(0); // where we were, survives a src swap
  const wasPlayingRef = useRef(true);
  const pendingSeekRef = useRef<number | null>(startAt > 0 ? startAt : null);
  const startedRef = useRef(false);
  const errorCountRef = useRef(0);

  const emit = useCallback((reason: PlayerTickReason) => {
    const video = videoRef.current;
    if (!video || !onTickRef.current) return;
    const durationSec = video.duration;
    if (!Number.isFinite(durationSec) || durationSec <= 0) return;
    const positionSec = reason === "ended" ? durationSec : video.currentTime;
    onTickRef.current({ positionSec, durationSec }, reason);
  }, []);

  const safePlay = useCallback(() => {
    // Browsers reject play() when autoplay is blocked or the source changed meanwhile: not an error for us.
    videoRef.current?.play().catch(() => {});
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) safePlay();
    else video.pause();
  }, [safePlay]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  }, []);

  const seekTo = (seconds: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return; // metadata not loaded yet: nothing to seek in
    video.currentTime = Math.max(0, Math.min(video.duration, seconds));
  };

  const skip = (seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    seekTo(video.currentTime + seconds);
  };

  const handleVolumeChange = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = value;
    video.muted = value === 0;
    setVolume(value);
    setMuted(value === 0);
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    seekTo(pct * duration);
  };

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  const resetHideTimer = useCallback(() => {
    setShowControls(true);
    if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current);
    hideTimeoutRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setShowControls(false);
        setShowSettings(false);
        setShowSpeedMenu(false);
      }
    }, 3500);
  }, []);

  // A new src (a refreshed token) must continue where we were, not restart.
  const prevSrcRef = useRef(src);
  useEffect(() => {
    if (prevSrcRef.current !== src) {
      prevSrcRef.current = src;
      pendingSeekRef.current = lastTimeRef.current > 0 ? lastTimeRef.current : null;
      setLoading(true);
    }
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    let seekTimer: ReturnType<typeof setTimeout> | null = null;

    const onPlay = () => {
      setEnded(false);
      wasPlayingRef.current = true;
      setPlaying(true);
    };
    const onPause = () => {
      setPlaying(false);
      if (!video.ended) {
        wasPlayingRef.current = false;
        emit("pause");
      }
    };
    const onTimeUpdate = () => {
      lastTimeRef.current = video.currentTime;
      setCurrentTime(video.currentTime);
    };
    const onLoadedMetadata = () => {
      setDuration(video.duration);
      const target = pendingSeekRef.current;
      pendingSeekRef.current = null;
      if (target !== null && Number.isFinite(video.duration) && target < video.duration - PLAYER_CONFIG.resumeEndGuardSec) {
        video.currentTime = target;
      }
      if (wasPlayingRef.current) safePlay();
    };
    const onCanPlay = () => {
      clearStall();
      setLoading(false);
    };
    const onProgress = () => {
      if (video.buffered.length > 0) {
        setBuffered(video.buffered.end(video.buffered.length - 1));
      }
    };
    // Buffering for more than 10 s = a dead connection or an expired token: ask for a fresh URL.
    const clearStall = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = null;
    };
    const onWaiting = () => {
      setLoading(true);
      if (!stallTimer) {
        stallTimer = setTimeout(() => {
          stallTimer = null;
          errorCountRef.current += 1;
          onErrorRef.current?.();
        }, PLAYER_CONFIG.stallMs);
      }
    };
    const onPlaying = () => {
      clearStall();
      setLoading(false);
      errorCountRef.current = 0;
      if (!startedRef.current) {
        startedRef.current = true;
        onStartRef.current?.();
      }
    };
    // Dragging or clicking around produces many "seeked" events: one save, 1 s after the last.
    const onSeeked = () => {
      if (seekTimer) clearTimeout(seekTimer);
      seekTimer = setTimeout(() => emit("seeked"), PLAYER_CONFIG.seekDebounceMs);
    };
    const onEnded = () => {
      emit("ended");
      setEnded(true);
    };
    const onVolumeChange = () => {
      setVolume(video.volume);
      setMuted(video.muted);
    };
    const onVideoError = () => {
      clearStall();
      setLoading(false);
      // Usually an expired stream token or a dropped connection. Ask the parent for a fresh URL.
      errorCountRef.current += 1;
      onErrorRef.current?.();
    };

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("progress", onProgress);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("ended", onEnded);
    video.addEventListener("volumechange", onVolumeChange);
    video.addEventListener("error", onVideoError);

    return () => {
      if (stallTimer) clearTimeout(stallTimer);
      if (seekTimer) clearTimeout(seekTimer);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("progress", onProgress);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("volumechange", onVolumeChange);
      video.removeEventListener("error", onVideoError);
    };
  }, [emit, safePlay]);

  // Task 4: report play/pause to the stream lease.
  useEffect(() => {
    onPlayingChangeRef.current?.(playing);
  }, [playing]);

  // Task 4: a billing screen pauses the video; closing it resumes only if the user had been watching.
  const pausedByPropRef = useRef(false);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (paused) {
      pausedByPropRef.current = !video.paused;
      video.pause();
    } else if (pausedByPropRef.current) {
      pausedByPropRef.current = false;
      safePlay();
    }
  }, [paused, safePlay]);

  // Autosave while playing.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => emit("interval"), PLAYER_CONFIG.saveIntervalMs);
    return () => clearInterval(id);
  }, [playing, emit]);

  // Tab hidden / page closing: send the position with a request that survives the page.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") emit("hidden");
    };
    const onPageHide = () => emit("hidden");
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [emit]);

  // Leaving the player inside the app (Exit button, Escape, back button): final save.
  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (!video) return;
      const durationSec = video.duration;
      if (onTickRef.current && Number.isFinite(durationSec) && durationSec > 0) {
        onTickRef.current({ positionSec: video.ended ? durationSec : video.currentTime, durationSec }, "exit");
      }
    };
  }, []);

  useEffect(() => {
    if (resumeToast === null) return;
    const id = setTimeout(() => setResumeToast(null), 6000);
    return () => clearTimeout(id);
  }, [resumeToast]);

  useEffect(() => {
    const onFullscreenChange = () =>
      setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "m") {
        toggleMute();
      } else if (e.key === "f") {
        toggleFullscreen();
      } else if (e.key === "ArrowLeft") {
        skip(-10);
      } else if (e.key === "ArrowRight") {
        skip(10);
      } else if (e.key === "Escape" && !fullscreen) {
        onExit();
      }
      resetHideTimer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    togglePlay,
    toggleMute,
    toggleFullscreen,
    resetHideTimer,
    fullscreen,
    onExit,
  ]);

  const progressPct = duration ? (currentTime / duration) * 100 : 0;
  const bufferedPct = duration ? (buffered / duration) * 100 : 0;

  const VolumeIcon =
    muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  return (
    <div
      ref={containerRef}
      className="relative w-full h-screen bg-black flex items-center justify-center group"
      onMouseMove={resetHideTimer}
      onMouseLeave={() => {
        if (playing) {
          setShowControls(false);
          setShowSettings(false);
          setShowSpeedMenu(false);
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget || e.target === videoRef.current) {
          togglePlay();
          resetHideTimer();
        }
      }}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        className="w-full h-full object-contain"
        autoPlay
        playsInline
        preload="auto"
        onClick={(e) => {
          e.stopPropagation();
          togglePlay();
        }}
      />

      {loading && !error && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-12 h-12 border-4 border-white/20 border-t-red-600 rounded-full animate-spin" />
        </div>
      )}

      <div
        className={cn(
          "absolute top-0 left-0 right-0 p-4 md:p-6 bg-gradient-to-b from-black/80 to-transparent transition-opacity duration-300",
          showControls ? "opacity-100" : "opacity-0 pointer-events-none",
        )}
      >
        <div className="flex items-center gap-4">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onExit();
            }}
            className="text-white hover:text-white/70 transition-colors flex items-center gap-2"
          >
            <X className="w-6 h-6" />
            <span className="text-sm font-medium hidden md:inline">Exit</span>
          </button>
          <div className="text-white">
            <h1 className="text-lg md:text-2xl font-bold">{title}</h1>
            {subtitle && <p className="text-sm text-white/70">{subtitle}</p>}
          </div>
        </div>
      </div>

      <div
        className={cn(
          "absolute bottom-0 left-0 right-0 px-4 md:px-8 pb-4 md:pb-6 bg-gradient-to-t from-black/90 via-black/40 to-transparent transition-opacity duration-300",
          showControls ? "opacity-100" : "opacity-0 pointer-events-none",
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="group/progress relative h-1.5 hover:h-2.5 bg-white/20 rounded-full cursor-pointer transition-all mb-3"
          onClick={handleSeek}
        >
          <div
            className="absolute h-full bg-white/30 rounded-full"
            style={{ width: `${bufferedPct}%` }}
          />
          <div
            className="absolute h-full bg-red-600 rounded-full"
            style={{ width: `${progressPct}%` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 w-3 h-3 md:w-4 md:h-4 bg-red-600 rounded-full opacity-0 group-hover/progress:opacity-100 transition-opacity shadow-lg"
            style={{ left: `calc(${progressPct}% - 6px)` }}
          />
        </div>

        <div className="flex items-center gap-2 md:gap-4">
          <div className="flex items-center gap-1 md:gap-2">
            <button
              onClick={() => skip(-10)}
              className="text-white hover:text-white/70 transition-colors p-1"
              aria-label="Skip back 10 seconds"
            >
              <Rewind className="w-5 h-5 md:w-6 md:h-6" />
            </button>
            <button
              onClick={togglePlay}
              className="text-white hover:text-white/70 transition-colors p-1"
              aria-label={playing ? "Pause" : "Play"}
            >
              {playing ? (
                <Pause className="w-7 h-7 md:w-8 md:h-8 fill-white" />
              ) : (
                <Play className="w-7 h-7 md:w-8 md:h-8 fill-white" />
              )}
            </button>
            <button
              onClick={() => skip(10)}
              className="text-white hover:text-white/70 transition-colors p-1"
              aria-label="Skip forward 10 seconds"
            >
              <FastForward className="w-5 h-5 md:w-6 md:h-6" />
            </button>
          </div>

          <div
            className="flex items-center gap-2 group/volume"
            onMouseEnter={() => setShowVolumeSlider(true)}
            onMouseLeave={() => setShowVolumeSlider(false)}
          >
            <button
              onClick={toggleMute}
              className="text-white hover:text-white/70 transition-colors p-1"
              aria-label={muted ? "Unmute" : "Mute"}
            >
              <VolumeIcon className="w-5 h-5 md:w-6 md:h-6" />
            </button>
            <div
              className={cn(
                "overflow-hidden transition-all duration-300",
                showVolumeSlider ? "w-20 md:w-24" : "w-0",
              )}
            >
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                className="w-full h-1 bg-white/30 rounded-full appearance-none cursor-pointer accent-red-600"
                style={{
                  background: `linear-gradient(to right, #dc2626 ${(muted ? 0 : volume) * 100}%, rgba(255,255,255,0.3) ${(muted ? 0 : volume) * 100}%)`,
                }}
              />
            </div>
          </div>

          <div className="text-white/90 text-sm md:text-base font-medium tabular-nums">
            <span>{formatTime(currentTime)}</span>
            <span className="text-white/50"> / {formatTime(duration)}</span>
          </div>

          <div className="ml-auto flex items-center gap-1 md:gap-2">
            {controlsExtra}
            <div className="relative">
              <button
                onClick={() => {
                  setShowSpeedMenu(!showSpeedMenu);
                  setShowSettings(false);
                }}
                className="text-white hover:text-white/70 transition-colors p-1 flex items-center gap-1"
                aria-label="Playback speed"
              >
                <Settings className="w-5 h-5 md:w-6 md:h-6" />
              </button>
              {showSpeedMenu && (
                <div className="absolute bottom-full right-0 mb-2 bg-black/90 border border-white/10 rounded-lg p-2 min-w-[140px] animate-fade-in">
                  <p className="text-white/60 text-xs uppercase tracking-wider mb-2 px-2">
                    Speed
                  </p>
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <button
                      key={rate}
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.playbackRate = rate;
                          setPlaybackRate(rate);
                        }
                        setShowSpeedMenu(false);
                      }}
                      className={cn(
                        "w-full text-left px-3 py-1.5 rounded text-sm transition-colors",
                        playbackRate === rate
                          ? "text-red-500 font-bold"
                          : "text-white/80 hover:bg-white/10 hover:text-white",
                      )}
                    >
                      {rate === 1 ? "Normal" : `${rate}x`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              onClick={toggleFullscreen}
              className="text-white hover:text-white/70 transition-colors p-1"
              aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            >
              {fullscreen ? (
                <Minimize className="w-5 h-5 md:w-6 md:h-6" />
              ) : (
                <Maximize className="w-5 h-5 md:w-6 md:h-6" />
              )}
            </button>
          </div>
        </div>
      </div>

      {overlay}

      {error && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-black/90 px-6 text-center">
          <p className="text-white text-lg font-semibold">Playback problem</p>
          <p className="text-white/70 max-w-md">{error}</p>
          <div className="flex gap-3">
            {onRetry && (
              <button
                onClick={onRetry}
                className="bg-white text-black font-bold px-6 py-2 rounded-md hover:bg-white/80 transition-colors"
              >
                Try again
              </button>
            )}
            <button
              onClick={onExit}
              className="border border-white/40 text-white px-6 py-2 rounded-md hover:bg-white/10 transition-colors"
            >
              Back
            </button>
          </div>
        </div>
      )}

      {offline && !error && <OfflineBanner />}

      {resumeToast !== null && !error && (
        <ResumeToast
          positionSec={resumeToast}
          onStartOver={() => {
            seekTo(0);
            setResumeToast(null);
            emit("startover");
          }}
        />
      )}

      {introRange && !ended && !error && currentTime >= introRange.startSec && currentTime < introRange.endSec && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            seekTo(introRange.endSec);
          }}
          className="absolute bottom-28 right-4 md:right-8 z-20 rounded border border-white/60 bg-black/70 px-5 py-2 font-semibold text-white hover:bg-white hover:text-black"
        >
          Skip intro
        </button>
      )}

      {ended && nextEpisode && onPlayNext && !error && (
        <NextEpisodeOverlay next={nextEpisode} onPlay={onPlayNext} onCancel={() => setEnded(false)} />
      )}

      {!playing && !loading && !error && !(ended && nextEpisode) && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          className="absolute inset-0 flex items-center justify-center"
          aria-label="Play"
        >
          <div className="w-16 h-16 md:w-20 md:h-20 bg-white/20 backdrop-blur-sm rounded-full flex items-center justify-center hover:bg-white/30 transition-colors">
            <Play className="w-8 h-8 md:w-10 md:h-10 text-white fill-white ml-1" />
          </div>
        </button>
      )}
    </div>
  );
}
