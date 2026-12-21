"use client";

import { usePlayGate } from "@/hooks/usePlayGate";
import { episodeHref } from "@/lib/titles";
import { formatDuration } from "@/lib/time";
import type { EpisodeCard } from "@/lib/seriesTypes";
import { Play } from "lucide-react";
import Link from "next/link";

/** One episode: thumbnail, number, title, runtime, a red progress bar when started, "Watched" when finished. */
export default function EpisodeRow({ episode }: { episode: EpisodeCard }) {
  const gate = usePlayGate();
  const p = episode.progress;
  const pct = p ? Math.max(0, Math.min(100, Math.round(p.percent))) : 0;
  return (
    <li>
      <Link
        href={gate.href(episodeHref(episode.id))}
        className="group flex gap-4 rounded-md p-3 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
      >
        <span className="w-6 shrink-0 self-center text-center text-xl text-white/60">{episode.episodeNumber}</span>
        <span className="relative block aspect-video w-32 shrink-0 overflow-hidden rounded bg-white/10 sm:w-44">
          {episode.thumbnail && <img src={episode.thumbnail} alt="" className="h-full w-full object-cover" />}
          <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
            <Play className="h-8 w-8 fill-white" />
          </span>
          {p && !p.completed && pct > 0 && (
            <span className="absolute inset-x-0 bottom-0 h-1 bg-white/30" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <span className="block h-full bg-red-600" style={{ width: `${pct}%` }} />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-medium">{episode.title}</span>
            <span className="shrink-0 text-sm text-white/60">{episode.durationSec ? formatDuration(episode.durationSec) : ""}</span>
          </span>
          {p?.completed && <span className="text-xs text-green-400">Watched</span>}
          <span className="mt-1 line-clamp-2 block text-sm text-white/60">{episode.description}</span>
        </span>
      </Link>
    </li>
  );
}
