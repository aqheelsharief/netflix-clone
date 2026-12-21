"use client";
import type { StatusBanner as Banner } from "@/lib/billing/dashboardState";

const TONE = {
  neutral: "bg-white/10 ring-white/20",
  info: "bg-sky-500/10 ring-sky-400/30",
  warning: "bg-amber-400/10 ring-amber-400/30",
} as const;

/* One message for the current state. The words carry the meaning; the colour is only a hint. */
export default function StatusBanner({ banner, busy, onAction }: { banner: Banner | null; busy: boolean; onAction: (kind: NonNullable<Banner["action"]>["kind"]) => void }) {
  if (!banner) return null;
  return (
    <div role="status" className={`mb-6 flex flex-col gap-3 rounded-lg px-4 py-3 text-sm ring-1 sm:flex-row sm:items-center sm:justify-between ${TONE[banner.tone]}`}>
      <p>{banner.text}</p>
      {banner.action && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onAction(banner.action!.kind)}
          className="min-h-11 shrink-0 rounded bg-white/15 px-4 py-2 font-semibold hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          {banner.action.label}
        </button>
      )}
    </div>
  );
}
