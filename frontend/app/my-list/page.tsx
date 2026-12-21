"use client";

import Footer from "@/components/Footer";
import MovieDetailModal from "@/components/MovieDetailModal";
import Navbar from "@/components/Navbar";
import RequireAuth from "@/components/RequireAuth";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/Authcontext";
import { useAsyncData } from "@/hooks/useAsyncData";
import { useFeedback } from "@/hooks/useFeedback";
import { getApiError } from "@/lib/api/apiError";
import { watchlistApi, type WatchlistItem, type WatchlistKind } from "@/lib/api/watchlistApi";
import type { Movie } from "@/lib/movie";
import { titleHref, titleToMovie } from "@/lib/titles";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Suspense, useState } from "react";

const TABS: { kind: WatchlistKind; label: string }[] = [
  { kind: "all", label: "All" },
  { kind: "movie", label: "Movies" },
  { kind: "series", label: "Series" },
];

function MyListContent() {
  const router = useRouter();
  const toast = useToast();
  const { selectedProfile } = useAuth();
  const profileId: string | undefined = selectedProfile?._id;
  const feedback = useFeedback(profileId);

  const [tab, setTab] = useState<WatchlistKind>("all");
  const [selected, setSelected] = useState<Movie | null>(null);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const list = useAsyncData((s) => watchlistApi.list(profileId!, tab, s), [profileId, tab], { enabled: !!profileId });
  const items = list.data ?? [];

  const openItem = (item: WatchlistItem) => {
    if (item.kind === "series") {
      router.push(titleHref(item));
      return;
    }
    setSelected(titleToMovie(item));
    setOpen(true);
  };

  // optimistic remove; the card comes back if the server refuses
  const remove = async (item: WatchlistItem) => {
    if (!profileId || removing) return;
    const before = list.data;
    setRemoving(item.id);
    list.setData((before ?? []).filter((entry) => !(entry.id === item.id && entry.kind === item.kind)));
    try {
      await watchlistApi.remove(profileId, item.id, item.kind);
      toast.success("Removed from My List");
    } catch (e) {
      list.setData(before);
      toast.error(getApiError(e).message || "Could not remove it");
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#141414] overflow-x-hidden text-white">
      <Suspense fallback={<div className="h-16" />}>
        <Navbar />
      </Suspense>
      <div className="px-4 pb-12 pt-24 md:px-12">
        <h1 className="mb-4 text-3xl font-bold">My List</h1>
        <div role="tablist" aria-label="Filter" className="mb-6 flex gap-2">
          {TABS.map((t) => (
            <button
              key={t.kind}
              role="tab"
              type="button"
              aria-selected={tab === t.kind}
              onClick={() => setTab(t.kind)}
              className={`rounded-full px-4 py-1 text-sm ${tab === t.kind ? "bg-white text-black" : "bg-white/10 hover:bg-white/20"}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {list.error ? (
          <div className="max-w-xl"><ErrorState message="We couldn't load your list." onRetry={list.reload} /></div>
        ) : !list.data ? (
          <div aria-busy="true" className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-video" />)}
          </div>
        ) : items.length === 0 ? (
          <EmptyState title="Nothing here yet" hint="Add movies and series to My List and they will show up here." />
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {items.map((item) => (
              <li key={`${item.kind}:${item.id}`} className="group relative overflow-hidden rounded-md bg-[#1a1a1a]">
                <button type="button" onClick={() => openItem(item)} className="block w-full text-left">
                  <span className="relative block aspect-video overflow-hidden">
                    <img src={item.backdrop || item.poster} alt="" className="h-full w-full object-cover" />
                    {item.kind === "series" && (
                      <span className="absolute left-2 top-2 rounded bg-black/70 px-1 text-[10px] font-semibold uppercase tracking-wide">Series</span>
                    )}
                  </span>
                  <span className="block p-2 md:p-3">
                    <span className="block truncate text-sm font-medium">{item.title}</span>
                    <span className="block truncate text-xs text-white/50">{(item.genres ?? []).join(" - ")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item.title} from My List`}
                  onClick={() => remove(item)}
                  className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border border-white/40 bg-black/70 opacity-0 hover:border-white focus:opacity-100 group-hover:opacity-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Footer />
      <MovieDetailModal
        movie={selected}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) list.reload(); // the title may have been added or removed inside the modal
        }}
        feedback={{ viewFor: feedback.viewFor, apply: feedback.apply }}
        onSelectMovie={(m) => {
          if (m.kind === "series") return router.push(titleHref({ kind: "series", id: m.id }));
          setSelected(m);
          setOpen(true);
        }}
      />
    </div>
  );
}

export default function MyListPage() {
  return (
    <RequireAuth requireProfile>
      <MyListContent />
    </RequireAuth>
  );
}
