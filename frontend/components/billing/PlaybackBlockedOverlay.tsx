"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import type { BlockedButton, BlockedView } from "@/lib/billing/playbackBlocked";

type Props = { view: BlockedView; onAction: (id: BlockedButton["id"]) => void };

/* An alertdialog over the (paused) player. Focus moves to it on open; Escape is the same as Back. */
export default function PlaybackBlockedOverlay({ view, onAction }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [view.kind]);
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/90 px-4">
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="blocked-title"
        aria-describedby="blocked-msg"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onAction("back");
          }
        }}
        className="max-w-md text-center text-white outline-none"
      >
        <h2 id="blocked-title" className="mb-2 text-xl font-semibold">{view.title}</h2>
        <p id="blocked-msg" className="mb-6 text-white/70">{view.message}</p>
        <div className="flex flex-wrap justify-center gap-3">
          {view.buttons.map((b, i) => (
            <button
              key={b.id}
              type="button"
              onClick={() => onAction(b.id)}
              className={i === 0 ? "min-h-11 rounded-md bg-white px-6 py-2 font-bold text-black hover:bg-white/80" : "min-h-11 rounded-md border border-white/40 px-6 py-2 text-white hover:bg-white/10"}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* The same screen on its own black page, for when the very first mint (or a refresh) is refused and there is no player. */
export function PlaybackBlockedScreen({ view, onRetry, onBack }: { view: BlockedView; onRetry: () => void; onBack: () => void }) {
  const router = useRouter();
  return (
    <div className="relative min-h-screen bg-black">
      <PlaybackBlockedOverlay
        view={view}
        onAction={(id) => {
          if (id === "view_plans") router.push("/pricing?reason=watch");
          else if (id === "manage_plan") router.push("/account/billing");
          else if (id === "try_again") onRetry();
          else onBack();
        }}
      />
    </div>
  );
}
