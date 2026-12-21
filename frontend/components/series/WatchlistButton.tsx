"use client";

import { useToast } from "@/components/ui/Toast";
import { getApiError } from "@/lib/api/apiError";
import { watchlistApi } from "@/lib/api/watchlistApi";
import { Check, Plus } from "lucide-react";
import { useEffect, useState } from "react";

/* Optimistic My List toggle for a movie or a series. A 409 on add means "already there" = success. Rolls back on any other error. */
type Props = { profileId: string; id: string; kind: "movie" | "series"; initial: boolean };

export default function WatchlistButton({ profileId, id, kind, initial }: Props) {
  const toast = useToast();
  const [inList, setInList] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setInList(initial), [initial, id]);

  const toggle = async () => {
    if (busy) return;
    const next = !inList;
    setBusy(true);
    setInList(next);
    try {
      if (next) await watchlistApi.add(profileId, id, kind);
      else await watchlistApi.remove(profileId, id, kind);
      toast.success(next ? "Added to My List" : "Removed from My List");
    } catch (e) {
      const err = getApiError(e);
      if (next && err.status === 409) toast.success("Added to My List");
      else {
        setInList(!next);
        toast.error(err.message || "Could not update My List");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={inList}
      className="flex items-center gap-2 rounded bg-white/20 px-5 py-2.5 font-semibold text-white hover:bg-white/30 disabled:opacity-60"
    >
      {inList ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
      {inList ? "In My List" : "My List"}
    </button>
  );
}
