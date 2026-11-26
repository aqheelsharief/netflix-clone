"use client";

import { Check, ThumbsUp } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toggleAction } from "@/lib/recLogic";
import type { FeedbackAction, FeedbackView } from "@/lib/types";

type Option = "more_like_this" | "not_interested" | "already_watched";
const OPTIONS: { key: Option; label: string; role: "menuitemradio" | "menuitemcheckbox" }[] = [
  { key: "more_like_this", label: "More like this", role: "menuitemradio" },
  { key: "not_interested", label: "Not interested", role: "menuitemradio" },
  { key: "already_watched", label: "Already watched", role: "menuitemcheckbox" },
];

type Props = {
  title: string;
  view: FeedbackView;
  onAction: (action: FeedbackAction) => void;
};

const isChecked = (view: FeedbackView, key: Option) => (key === "already_watched" ? view.watched : view.sentiment === key);

/*
| Popover on the card's existing thumbs control (no new icon, the card layout does not change).
| It is rendered in a portal: the card clips its content (overflow-hidden), a child popover would be cut off.
| Keyboard: Enter / Space / ArrowDown open; arrows move; Enter or Space selects; Escape closes and returns
| focus to the trigger; Tab and a click outside close it. While a request for this title is in flight,
| the options are disabled. Choosing the selected option again clears it.
*/
export default function FeedbackMenu({ title, view, onAction }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const active = view.sentiment !== null || view.watched;

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // Place the menu under the trigger (above it when there is no room), then focus the first option.
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const height = 3 * 40 + 8;
    const below = rect.bottom + 6 + height <= window.innerHeight;
    setPos({
      top: below ? rect.bottom + 6 : Math.max(8, rect.top - 6 - height),
      left: Math.min(Math.max(8, rect.left), window.innerWidth - 200),
    });
  }, [open]);

  useEffect(() => {
    if (!open || !pos) return;
    const items = menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])");
    (items?.[0] ?? menuRef.current)?.focus();
  }, [open, pos]);

  // Outside click, scroll and resize close it (a fixed menu would drift away from its card).
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onAway = () => close(false);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onAway, true);
    window.addEventListener("resize", onAway);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onAway, true);
      window.removeEventListener("resize", onAway);
    };
  }, [open, close]);

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
    e.stopPropagation(); // the card behind must not react to keys typed in the menu
  };

  const choose = (key: Option) => {
    onAction(toggleAction(view, key));
    close(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Rate ${title}`}
        title="Rate this title"
        className={`w-8 h-8 border-2 rounded-full flex items-center justify-center text-white transition-colors ${
          active ? "border-white bg-white/20" : "border-white/60 hover:border-white"
        }`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
      >
        <ThumbsUp className={`w-3.5 h-3.5 ${view.sentiment === "more_like_this" ? "fill-white" : ""}`} />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={`Rate ${title}`}
            tabIndex={-1}
            style={{ position: "fixed", top: pos.top, left: pos.left }}
            className="z-[120] w-48 rounded-md border border-white/15 bg-[#1f1f1f] py-1 text-sm text-white shadow-2xl outline-none"
            onKeyDown={onMenuKeyDown}
            onClick={(e) => e.stopPropagation()}
          >
            {OPTIONS.map(({ key, label, role }) => {
              const checked = isChecked(view, key);
              return (
                <button
                  key={key}
                  type="button"
                  role={role}
                  aria-checked={checked}
                  disabled={view.busy}
                  tabIndex={-1}
                  className="flex h-10 w-full items-center gap-2 px-3 text-left hover:bg-white/10 focus:bg-white/15 focus:outline-none disabled:opacity-50"
                  onClick={() => choose(key)}
                >
                  <span className="flex h-4 w-4 items-center justify-center">{checked && <Check className="h-4 w-4 text-green-500" />}</span>
                  {label}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
