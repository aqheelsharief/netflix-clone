"use client";

import { useAuth } from "@/context/Authcontext";
import { recommendationApi } from "@/lib/api/recommendationApi";
import { Movie } from "@/lib/movie";
import { toggleAction } from "@/lib/recLogic";
import { recToMovie } from "@/lib/recToMovie";
import { titleHref } from "@/lib/titles";
import type { FeedbackAction, FeedbackView } from "@/lib/types";
import axios from "axios";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Dialog, DialogClose, DialogContent } from "./ui/dialog";
import { Skeleton } from "./ui/StateViews";
import { Play, Plus, ThumbsDown, ThumbsUp, Volume2, X } from "lucide-react";

type MovieDetailModalProps = {
  movie: Movie | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Feedback buttons (the reliable path on touch screens). Same state as the card menu. */
  feedback?: { viewFor: (id: string) => FeedbackView; apply: (target: { id: string }, action: FeedbackAction) => void };
  /** Click on a "More Like This" title: the page decides what to open. */
  onSelectMovie?: (movie: Movie) => void;
};

type SimilarState = { status: "loading" | "ready" | "error"; items: Movie[] };

const MovieDetailModal = ({
  movie,
  open,
  onOpenChange,
  feedback,
  onSelectMovie,
}: MovieDetailModalProps) => {
  const router = useRouter();
  const { selectedProfile } = useAuth();
  const profileId: string | undefined = selectedProfile?._id;
  const movieId = movie?.id;
  const [similar, setSimilar] = useState<SimilarState>({ status: "loading", items: [] });

  // Loaded lazily, only while the modal is open, once per title. A failure hides the strip: the modal still works.
  useEffect(() => {
    if (!open || !movieId || !profileId) return;
    const controller = new AbortController();
    setSimilar({ status: "loading", items: [] });
    recommendationApi
      .similar(profileId, movieId, controller.signal)
      .then((data) => setSimilar({ status: "ready", items: data.items.map(recToMovie) }))
      .catch((error) => {
        if (!axios.isCancel(error)) setSimilar({ status: "error", items: [] });
      });
    return () => controller.abort();
  }, [open, movieId, profileId]);

  if (!movie) return null;
  const view = feedback?.viewFor(movie.id);
  const rate = (option: "more_like_this" | "not_interested" | "already_watched") => {
    if (feedback && view) feedback.apply(movie, toggleAction(view, option));
  };
  const matchValue = movie.matchPct ?? movie.match;
  const handlePlay = () => {
    onOpenChange(false);
    router.push(titleHref({ kind: "movie", id: movie.id }));
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
       className="
        !w-[95vw]
        !max-w-[1100px]
        sm:!max-w-[1100px]
        lg:!max-w-[1100px]

        !p-0
        !overflow-y-auto
        !overflow-x-hidden

        bg-[#181818]
        border-none
        rounded-lg

        !max-h-[90vh]

        scrollbar-hide
        [&>button:last-child]:hidden
    "
      >
        <div className="relative w-full">
          <div className="relative h-[300px] md:h-[500px] w-full">
            <img
              src={movie.backdrop}
              alt={movie.title}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#181818] via-[#181818]/40 to-transparent" />

            <DialogClose className="absolute top-4 right-4 w-9 h-9 bg-black/70 rounded-full flex items-center justify-center text-white hover:bg-black transition-colors z-10">
              <X className="w-5 h-5" />
            </DialogClose>

            <div className="absolute bottom-8 left-8 right-8 md:left-12 md:right-12">
              <h2 className="text-2xl md:text-4xl font-black text-white mb-4 text-shadow-lg">
                {movie.title}
              </h2>
              <div className="flex items-center gap-3">
                <button
                  onClick={handlePlay}
                  className="flex items-center gap-2 bg-white text-black px-6 py-2 rounded-md font-bold hover:bg-white/80 transition-colors"
                >
                  <Play className="w-5 h-5 fill-black" />
                  Play
                </button>
                <button
                  className="w-10 h-10 border-2 border-white/60 rounded-full flex items-center justify-center text-white hover:border-white hover:bg-white/10 transition-colors"
                  aria-label="Add to list"
                >
                  <Plus className="w-5 h-5" />
                </button>
                <button
                  className={`w-10 h-10 border-2 rounded-full flex items-center justify-center text-white hover:border-white hover:bg-white/10 transition-colors ${view?.sentiment === "more_like_this" ? "border-white bg-white/20" : "border-white/60"}`}
                  aria-label="More like this"
                  aria-pressed={view?.sentiment === "more_like_this"}
                  disabled={view?.busy}
                  onClick={() => rate("more_like_this")}
                >
                  <ThumbsUp className="w-4 h-4" />
                </button>
                <button
                  className={`w-10 h-10 border-2 rounded-full flex items-center justify-center text-white hover:border-white hover:bg-white/10 transition-colors ${view?.sentiment === "not_interested" ? "border-white bg-white/20" : "border-white/60"}`}
                  aria-label="Not interested"
                  aria-pressed={view?.sentiment === "not_interested"}
                  disabled={view?.busy}
                  onClick={() => rate("not_interested")}
                >
                  <ThumbsDown className="w-4 h-4" />
                </button>
                <button
                  className="w-10 h-10 border-2 border-white/60 rounded-full flex items-center justify-center text-white hover:border-white hover:bg-white/10 transition-colors ml-auto"
                  aria-label="Mute"
                >
                  <Volume2 className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>

          <div className="px-8 md:px-12 py-6 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2">
              <div className="flex items-center gap-3 mb-4 flex-wrap">
                {matchValue > 0 && (
                  <span className="text-green-500 font-bold" title={movie.reason}>
                    {matchValue}% Match
                  </span>
                )}
                <span className="text-white/70 text-sm">{movie.year}</span>
                <span className="border border-white/40 text-white/70 px-1.5 text-xs">
                  {movie.rating}
                </span>
                <span className="text-white/70 text-sm">{movie.duration}</span>
                <span className="border border-white/40 text-white/70 px-2 text-xs uppercase tracking-wider">
                  HD
                </span>
                {movie.isNew && (
                  <span className="text-red-500 font-bold text-xs uppercase tracking-wider">
                    New
                  </span>
                )}
              </div>
              {feedback && view && (
                <div role="group" aria-label="Rate this title" className="mb-4 flex flex-wrap gap-2">
                  {(
                    [
                      ["more_like_this", "More like this", view.sentiment === "more_like_this"],
                      ["not_interested", "Not interested", view.sentiment === "not_interested"],
                      ["already_watched", "Already watched", view.watched],
                    ] as const
                  ).map(([key, label, on]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      disabled={view.busy}
                      onClick={() => rate(key)}
                      className={`rounded-full border px-3 py-1.5 text-sm text-white transition-colors disabled:opacity-50 ${
                        on ? "border-white bg-white/20" : "border-white/40 hover:border-white hover:bg-white/10"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-white/90 text-sm md:text-base leading-relaxed">
                {movie.longDescription}
              </p>
            </div>

            <div className="space-y-4 text-sm">
              <div>
                <span className="text-white/50">Cast: </span>
                <span className="text-white/90">{movie.cast.join(", ")}</span>
              </div>
              <div>
                <span className="text-white/50">Genres: </span>
                <span className="text-white/90">{movie.genres.join(", ")}</span>
              </div>
              <div>
                <span className="text-white/50">This is: </span>
                <span className="text-white/90">
                  Suspenseful, Gritty, Intense
                </span>
              </div>
            </div>
          </div>

          {similar.status !== "error" && (similar.status === "loading" || similar.items.length > 0) && (
            <div className="px-8 md:px-12 pb-8">
              <h3 className="text-white text-xl font-bold mb-4">More Like This</h3>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {similar.status === "loading"
                  ? [0, 1, 2].map((i) => <Skeleton key={i} className="aspect-video" />)
                  : similar.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectMovie?.(item)}
                        className="bg-[#2a2a2a] rounded-md overflow-hidden text-left hover:ring-2 hover:ring-white/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      >
                        <div className="aspect-video bg-gradient-to-br from-gray-700 to-gray-900">
                          {item.backdrop && <img src={item.backdrop} alt="" className="h-full w-full object-cover" />}
                        </div>
                        <div className="p-3">
                          <p className="text-white text-sm font-medium truncate">{item.title}</p>
                          <p className="text-white/50 text-xs truncate">
                            {[item.year || null, item.genres.slice(0, 2).join(" - ")].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                      </button>
                    ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default MovieDetailModal;
