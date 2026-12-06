"use client";

import { Movie } from "@/lib/movie";
import type { FeedbackAction, FeedbackView } from "@/lib/types";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import MovieCard from "./MovieCard";
import { Skeleton } from "./ui/StateViews";

type MovieRowProps = {
  title: string;
  movies: Movie[];
  onSelectMovie: (movie: Movie) => void;
  isTop10?: boolean;
  /** movie id -> percent watched. Cards in this map get a progress bar. */
  progressById?: Record<string, number>;
  /** Adds a remove button to every card (Continue Watching). */
  onRemove?: (movie: Movie) => void;
  /** Feedback menu on every card: how to read a title's state and what to do with a choice. */
  feedbackFor?: (id: string) => FeedbackView;
  onFeedback?: (movie: Movie, action: FeedbackAction) => void;
  /** Small line under the title (cold start: "Popular right now..."). */
  subtitle?: string;
  /** Skeleton strip, same card size so nothing jumps when the real row arrives. */
  loading?: boolean;
  /** One-line message + Retry instead of the strip. */
  error?: string;
  onRetry?: () => void;
  /** "Load more" tile at the end of the strip. */
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  loadMoreFailed?: boolean;
};
const CARD_SIZE = "w-[160px] md:w-[240px] lg:w-[280px] aspect-video";
const MovieRow = ({
  title,
  movies,
  onSelectMovie,
  isTop10,
  progressById,
  onRemove,
  feedbackFor,
  onFeedback,
  subtitle,
  loading,
  error,
  onRetry,
  hasMore,
  onLoadMore,
  loadingMore,
  loadMoreFailed,
}: MovieRowProps) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showLeft, setShowLeft] = useState(false);
  const [showRight, setShowRight] = useState(true);

  const scroll = (direction: "left" | "right") => {
    if (!scrollRef.current) return;
    const { clientWidth, scrollWidth, scrollLeft } = scrollRef.current;
    const scrollAmount = clientWidth * 0.85;
    scrollRef.current.scrollBy({
      left: direction === "left" ? -scrollAmount : scrollAmount,
      behavior: "smooth",
    });
    setTimeout(() => {
      if (!scrollRef.current) return;
      setShowLeft(scrollRef.current.scrollLeft > 10);
      setShowRight(
        scrollRef.current.scrollLeft < scrollWidth - clientWidth - 10,
      );
    }, 500);
  };

  if (loading) {
    return (
      <div className="mb-8 md:mb-12" aria-busy="true" aria-label={`Loading ${title}`}>
        <Skeleton className="mb-3 mx-4 md:mx-12 h-6 w-48" />
        <div className="flex gap-2 md:gap-3 overflow-hidden px-4 md:px-12">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className={`flex-shrink-0 ${CARD_SIZE}`} />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mb-8 md:mb-12">
        <h2 className="text-white text-lg md:text-xl lg:text-2xl font-bold mb-2 md:mb-3 px-4 md:px-12">{title}</h2>
        <div role="alert" className="mx-4 md:mx-12 flex flex-wrap items-center gap-3 rounded-md border border-white/10 bg-white/5 px-4 py-6 text-sm text-white/80">
          <span>{error}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded bg-white/15 px-4 py-1.5 font-medium text-white hover:bg-white/25"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="group/row relative mb-8 md:mb-12">
      <h2 className="text-white text-lg md:text-xl lg:text-2xl font-bold mb-2 md:mb-3 px-4 md:px-12">
        {title}
      </h2>
      {subtitle && <p className="-mt-1 mb-2 px-4 md:px-12 text-xs md:text-sm text-white/50">{subtitle}</p>}

      <div className="relative">
        {showLeft && (
          <>
            <button
              onClick={() => scroll("left")}
              className="absolute left-0 top-0 bottom-0 z-20 w-12 md:w-16 flex items-center justify-center bg-black/50 hover:bg-black/70 transition-colors opacity-0 group-hover/row:opacity-100"
              aria-label="Scroll left"
            >
              <ChevronLeft className="w-8 h-8 text-white" />
            </button>
            <div className="absolute left-12 md:left-16 top-0 bottom-0 w-16 row-fade-left pointer-events-none z-10" />
          </>
        )}

        <div
          ref={scrollRef}
          className="flex gap-2 md:gap-3 overflow-x-auto scrollbar-hide px-4 md:px-12 scroll-smooth"
        >
          {movies.map((movie, index) => (
            <MovieCard
              key={movie.id}
              movie={movie}
              onSelect={onSelectMovie}
              rank={isTop10 ? index + 1 : undefined}
              progressPct={progressById?.[movie.id]}
              onRemove={onRemove}
              // feedback (More like this / Not interested) is movie-only: the backend has no series feedback
              feedback={
                feedbackFor && onFeedback && movie.kind !== "series" ? { view: feedbackFor(movie.id), onAction: onFeedback } : undefined
              }
            />
          ))}
          {hasMore && onLoadMore && (
            <button
              type="button"
              onClick={onLoadMore}
              disabled={loadingMore}
              className={`flex-shrink-0 ${CARD_SIZE} rounded-md border border-dashed border-white/25 bg-white/5 text-sm font-medium text-white/80 hover:bg-white/10 disabled:cursor-wait`}
            >
              {loadingMore ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading...
                </span>
              ) : loadMoreFailed ? (
                "Couldn't load more. Retry"
              ) : (
                "Load more"
              )}
            </button>
          )}
        </div>

        {showRight && (
          <>
            <button
              onClick={() => scroll("right")}
              className="absolute right-0 top-0 bottom-0 z-20 w-12 md:w-16 flex items-center justify-center bg-black/50 hover:bg-black/70 transition-colors opacity-0 group-hover/row:opacity-100"
              aria-label="Scroll right"
            >
              <ChevronRight className="w-8 h-8 text-white" />
            </button>
            <div className="absolute right-12 md:right-16 top-0 bottom-0 w-16 row-fade-right pointer-events-none z-10" />
          </>
        )}
      </div>
    </div>
  );
};

export default MovieRow;
