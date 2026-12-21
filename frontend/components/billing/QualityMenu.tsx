"use client";
import { useEffect, useRef, useState } from "react";
import type { QualityMenuModel } from "@/lib/billing/qualityMenu";

type Props = { model: QualityMenuModel; busy: boolean; onChoose: (value: number | null) => void };

/* Keyboard friendly: the button opens a menu of radio items; Escape closes; locked rows are disabled and name the plan. */
export default function QualityMenu({ model, busy, onChoose }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Video quality"
        onClick={() => setOpen((o) => !o)}
        className="rounded p-1 text-sm font-semibold text-white hover:text-white/70 focus-visible:outline-2 focus-visible:outline-white"
      >
        Quality
      </button>
      <span className="sr-only" role="status" aria-live="polite">{model.announce}</span>
      {open && (
        <div role="menu" aria-label="Video quality" className="absolute bottom-full right-0 mb-2 min-w-[190px] rounded-lg border border-white/10 bg-black/90 p-2">
          {model.options.map((o) => (
            <button
              key={String(o.value)}
              type="button"
              role="menuitemradio"
              aria-checked={o.selected}
              disabled={o.locked || busy}
              onClick={() => {
                setOpen(false);
                if (!o.selected) onChoose(o.value);
              }}
              className={`flex w-full items-center justify-between gap-3 rounded px-3 py-1.5 text-left text-sm disabled:cursor-not-allowed ${o.selected ? "font-bold text-red-500" : o.locked ? "text-white/40" : "text-white/80 hover:bg-white/10 hover:text-white"}`}
            >
              <span>{o.label}</span>
              {o.locked && <span className="text-xs">{o.hint ?? "Higher plan"}</span>}
              {o.selected && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
