"use client";

import { Eye, EyeOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function StatusPill({ published }: { published: boolean }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold", published ? "bg-green-500/15 text-green-400" : "bg-white/10 text-white/60")}>
      {published ? "Published" : "Draft"}
    </span>
  );
}

/** One button for publish / unpublish. The server decides if publishing is allowed (409 PUBLISH_BLOCKED): the caller shows its message. */
export function PublishButton({ published, busy, onToggle, label }: { published: boolean; busy?: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={busy}
      aria-label={`${published ? "Unpublish" : "Publish"} ${label}`}
      className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white hover:bg-white/20 disabled:opacity-50"
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : published ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      {published ? "Unpublish" : "Publish"}
    </button>
  );
}
