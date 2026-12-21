"use client";

import { useFeedback } from "@/hooks/useFeedback";
import { toggleAction } from "@/lib/recLogic";

/* The same three choices as the movie modal. The series page is the only place to reach them on touch screens. */
export default function FeedbackButtons({ profileId, seriesId }: { profileId: string; seriesId: string }) {
  const feedback = useFeedback(profileId);
  const view = feedback.viewFor(seriesId);
  const options = [
    ["more_like_this", "More like this", view.sentiment === "more_like_this"],
    ["not_interested", "Not interested", view.sentiment === "not_interested"],
    ["already_watched", "Already watched", view.watched],
  ] as const;

  return (
    <div role="group" aria-label="Rate this series" className="flex flex-wrap gap-2">
      {options.map(([key, label, on]) => (
        <button
          key={key}
          type="button"
          aria-pressed={on}
          disabled={view.busy || !feedback.loaded}
          onClick={() => void feedback.apply({ id: seriesId, kind: "series" }, toggleAction(view, key))}
          className={`rounded-full border px-3 py-1.5 text-sm text-white transition-colors disabled:opacity-50 ${
            on ? "border-white bg-white/20" : "border-white/40 hover:border-white hover:bg-white/10"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
