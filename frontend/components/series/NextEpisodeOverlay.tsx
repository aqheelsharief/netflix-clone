"use client";

import { Play } from "lucide-react";
import { useEffect, useState } from "react";

export type NextEpisodeInfo = { label: string; title: string; thumbnail: string };

/* Shown when an episode ends. Counts down and calls onPlay; Cancel stays on this episode; Play now skips the wait. */
export default function NextEpisodeOverlay({
  next,
  onPlay,
  onCancel,
  seconds = 8,
}: {
  next: NextEpisodeInfo;
  onPlay: () => void;
  onCancel: () => void;
  seconds?: number;
}) {
  const [left, setLeft] = useState(seconds);

  useEffect(() => {
    if (left <= 0) {
      onPlay();
      return;
    }
    const id = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(id);
    // onPlay is stable enough per render; re-arming on every tick is intended
  }, [left, onPlay]);

  return (
    <div role="dialog" aria-label="Next episode" className="absolute bottom-28 right-4 z-30 w-72 rounded-md border border-white/15 bg-black/90 p-3 text-white md:right-8">
      <p className="mb-2 text-xs uppercase tracking-wide text-white/60">Next episode in {left}s</p>
      <div className="flex gap-3">
        {next.thumbnail && <img src={next.thumbnail} alt="" className="h-14 w-24 shrink-0 rounded object-cover" />}
        <div className="min-w-0">
          <p className="text-sm text-white/70">{next.label}</p>
          <p className="truncate font-medium">{next.title}</p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onPlay} className="flex flex-1 items-center justify-center gap-1 rounded bg-white py-1.5 text-sm font-semibold text-black hover:bg-white/80">
          <Play className="h-4 w-4 fill-black" /> Play now
        </button>
        <button type="button" onClick={onCancel} className="rounded border border-white/40 px-3 py-1.5 text-sm hover:bg-white/10">
          Cancel
        </button>
      </div>
    </div>
  );
}
