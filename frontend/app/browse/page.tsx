"use client";

import Footer from "@/components/Footer";
import HeroBanner from "@/components/HeroBanner";
import MovieDetailModal from "@/components/MovieDetailModal";
import MovieRow from "@/components/MovieRow";
import Navbar from "@/components/Navbar";
import RequireAuth from "@/components/RequireAuth";
import { useAuth } from "@/context/Authcontext";
import axiosInstance from "@/lib/axios";
import { Movie } from "@/lib/movie";
import { toMovie, type ApiMovie } from "@/lib/movieApi";
import { recToMovie } from "@/lib/recToMovie";
import type { FeedbackAction } from "@/lib/types";
import { useFeedback } from "@/hooks/useFeedback";
import { useRecommendationHome } from "@/hooks/useRecommendationHome";
import { EmptyState } from "@/components/ui/StateViews";
import { progressApi, type ContinueItem } from "@/lib/api/progressApi";
import { episodeHref, titleHref, titleToMovie } from "@/lib/titles";
import { episodeLabel } from "@/lib/time";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import { useToast } from "@/components/ui/Toast";
import { useRouter } from "next/navigation";
import { usePlayGate } from "@/hooks/usePlayGate";
import NoPlanStrip from "@/components/billing/NoPlanStrip";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

function NavbarWithSuspense() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#141414]" />}>
      <Navbar />
    </Suspense>
  );
}

/** One Continue Watching card. `href` is where a click goes: a movie's player, or the exact episode to resume. */
type ContinueEntry = { movie: Movie; percent: number | undefined; href: string; contentType: "movie" | "series" };

const toContinueEntry = (item: ContinueItem): ContinueEntry => {
  if (item.kind === "series") {
    const label = episodeLabel(item.resume.seasonNumber, item.resume.episodeNumber);
    const card = titleToMovie({ kind: "series", id: item.id, title: item.title, poster: item.poster, backdrop: item.backdrop, genres: [], maturityRating: item.maturityRating });
    return {
      // the card shows the episode ("S1:E3") where a movie shows its length
      movie: { ...card, duration: label },
      // "next episode" starts at 0: no bar, no "Resume"
      percent: item.resume.isNext ? undefined : item.progress.percent,
      href: episodeHref(item.resume.episodeId),
      contentType: "series",
    };
  }
  const movie = toMovie(item.movie);
  return { movie, percent: item.progress.percent, href: titleHref({ kind: "movie", id: movie.id }), contentType: "movie" };
};

function BrowseContent() {
  const { selectedProfile } = useAuth();
  const router = useRouter();
  const gate = usePlayGate();
  const toast = useToast();

  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [movies, setMovies] = useState<Movie[]>([]);
  const [moviesLoading, setMoviesLoading] = useState(true);
  const [moviesError, setMoviesError] = useState("");

  // Continue Watching: per profile, kept in sync with the server (other devices included).
  const [continueItems, setContinueItems] = useState<ContinueEntry[]>([]);
  const [continueLoading, setContinueLoading] = useState(true);
  // "Remove" waits PLAYER_CONFIG.undoRemoveMs before telling the server, so Undo needs no endpoint.
  const [undo, setUndo] = useState<ContinueEntry | null>(null);
  const removal = useRef<{ profileId: string; movieId: string; contentType: "movie" | "series"; timer: ReturnType<typeof setTimeout> } | null>(null);
  const lastContinueFetch = useRef(0);
  const profileId: string | undefined = selectedProfile?._id;

  // Recommendations (server-ranked rows) and the feedback marks of the active profile.
  const home = useRecommendationHome(profileId);
  const feedback = useFeedback(profileId, { onHide: home.removeItem, onRestore: home.restoreItem });
  const { merge: mergeFeedback, apply: applyFeedback } = feedback;
  useEffect(() => {
    mergeFeedback(home.items); // items carry their own feedback state: no extra request
  }, [home.items, mergeFeedback]);
  const onFeedback = useCallback((movie: Movie, action: FeedbackAction) => void applyFeedback(movie, action), [applyFeedback]);
  const recRows = useMemo(
    () => home.rows.map((row) => ({ key: row.key, title: row.title, movies: row.items.map(recToMovie) })),
    [home.rows],
  );
  const noop = useCallback(() => {}, []);

  const loadContinue = useCallback(async () => {
    if (!profileId) return;
    lastContinueFetch.current = Date.now();
    try {
      const items = await progressApi.continueWatching(profileId);
      // The profile may have changed while waiting: ignore a late answer for another profile.
      if (profileId !== selectedProfileIdRef.current) return;
      setContinueItems(items.map(toContinueEntry));
    } catch {
      /* the row is optional: keep what we have, the rest of the page still works */
    } finally {
      setContinueLoading(false);
    }
  }, [profileId]);

  const selectedProfileIdRef = useRef<string | undefined>(profileId);
  selectedProfileIdRef.current = profileId;

  useEffect(() => {
    setContinueItems([]); // never show another profile's row while loading
    setContinueLoading(true);
    void loadContinue();
  }, [loadContinue]);

  // Came back to this tab (maybe after watching on another device): refresh, at most every 10 s.
  useEffect(() => {
    const refetch = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastContinueFetch.current < PLAYER_CONFIG.continueRefetchThrottleMs) return;
      void loadContinue();
    };
    window.addEventListener("focus", refetch);
    document.addEventListener("visibilitychange", refetch);
    return () => {
      window.removeEventListener("focus", refetch);
      document.removeEventListener("visibilitychange", refetch);
    };
  }, [loadContinue]);

  const commitRemoval = useCallback(async () => {
    const pending = removal.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    removal.current = null;
    setUndo(null);
    try {
      await progressApi.removeFromContinue(pending.profileId, pending.movieId, pending.contentType);
    } catch {
      toast.error("Could not remove it. Please try again.");
      void loadContinue(); // the row comes back, matching the server
    }
  }, [loadContinue, toast]);

  const removeFromContinue = async (movie: Movie) => {
    if (!profileId) return;
    await commitRemoval(); // a second removal commits the first one right away
    const item = continueItems.find((entry) => entry.movie.id === movie.id);
    setContinueItems((items) => items.filter((entry) => entry.movie.id !== movie.id));
    if (item) setUndo(item);
    removal.current = {
      profileId,
      movieId: movie.id,
      contentType: item?.contentType ?? "movie",
      timer: setTimeout(() => void commitRemoval(), PLAYER_CONFIG.undoRemoveMs),
    };
  };

  const undoRemoval = () => {
    const pending = removal.current;
    if (!pending || !undo) return;
    clearTimeout(pending.timer);
    removal.current = null;
    setContinueItems((items) => [undo, ...items]);
    setUndo(null);
  };

  // Leaving the page inside the undo window must still remove it.
  useEffect(() => () => void commitRemoval(), [commitRemoval]);

  const progressById = useMemo(
    () => Object.fromEntries(continueItems.filter((item) => item.percent !== undefined).map((item) => [item.movie.id, item.percent as number])),
    [continueItems],
  );

  const handleSelectMovie = (movie: Movie) => {
    // a series has its own page; only movies open the detail modal
    if (movie.kind === "series") {
      router.push(titleHref({ kind: "series", id: movie.id }));
      return;
    }
    setSelectedMovie(movie);
    setModalOpen(true);
  };

  // The server applies the maturity limit only when it knows the profile, so never ask without one.
  const fetchMovies = useCallback(async () => {
    if (!profileId) return;
    try {
      setMoviesLoading(true);
      setMoviesError("");
      const response = await axiosInstance.get("/movies", {
        params: { limit: 100, profileId },
      });
      if (profileId !== selectedProfileIdRef.current) return; // late answer for another profile
      const list: ApiMovie[] = response.data?.movies || [];
      setMovies(list.map(toMovie));
    } catch (error: any) {
      console.error("Failed to fetch movies:", error);
      setMoviesError(
        error?.response?.data?.message || "Could not load movies.",
      );
    } finally {
      setMoviesLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    setMovies([]); // never show another profile's titles while loading
    fetchMovies();
  }, [fetchMovies]);

  // Everything below is built from the real movies in the database, minus the titles this profile
  // marked Not interested or Already watched (filtered at render time, so Undo brings them back at once).
  const visibleMovies = useMemo(
    () => movies.filter((movie) => !feedback.hiddenIds.has(movie.id)),
    [movies, feedback.hiddenIds],
  );

  const hero = useMemo(
    () =>
      visibleMovies.find((movie) => movie.isTop10) ??
      visibleMovies.find((movie) => movie.isNew) ??
      visibleMovies[0] ??
      null,
    [visibleMovies],
  );

  const top10 = useMemo(
    () => visibleMovies.filter((movie) => movie.isTop10).slice(0, 10),
    [visibleMovies],
  );

  const newReleases = useMemo(
    () => visibleMovies.filter((movie) => movie.isNew),
    [visibleMovies],
  );

  const genreRows = useMemo(() => {
    const byGenre = new Map<string, Movie[]>();
    for (const movie of visibleMovies) {
      for (const genre of movie.genres) {
        if (!byGenre.has(genre)) byGenre.set(genre, []);
        byGenre.get(genre)!.push(movie);
      }
    }
    return [...byGenre.entries()]
      .filter(([, list]) => list.length >= 2)
      .map(([title, list]) => ({ title, movies: list }));
  }, [visibleMovies]);

  return (
    <div className="min-h-screen bg-[#141414] overflow-x-hidden">
      <NavbarWithSuspense />

      <main className="relative">
        {moviesLoading ? (
          <div className="min-h-screen flex items-center justify-center">
            <div className="w-10 h-10 border-4 border-white/20 border-t-red-600 rounded-full animate-spin" />
          </div>
        ) : moviesError ? (
          <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-4 text-center">
            <p className="text-white/80 text-lg">{moviesError}</p>
            <button
              onClick={fetchMovies}
              className="bg-white text-black font-bold px-6 py-2 rounded-md hover:bg-white/80 transition-colors"
            >
              Try again
            </button>
          </div>
        ) : movies.length === 0 ? (
          <div className="min-h-screen flex flex-col items-center justify-center gap-2 px-4 text-center">
            <p className="text-white text-xl font-bold">No movies yet</p>
            <p className="text-white/60">
              An admin can add movies from the Upload page.
            </p>
          </div>
        ) : (
          <>
            <NoPlanStrip />
            {hero && <HeroBanner movie={hero} onMoreInfo={handleSelectMovie} />}

            <div className="relative z-20 -mt-16 md:-mt-32 pb-12">
              {continueLoading && (
                <div className="mx-4 md:mx-12 mb-8 md:mb-12 h-40 rounded-md bg-white/5 animate-pulse" />
              )}

              {continueItems.length > 0 && (
                <MovieRow
                  title={`Continue Watching for ${selectedProfile?.name ?? "You"}`}
                  movies={continueItems.map((item) => item.movie)}
                  progressById={progressById}
                  onSelectMovie={(movie) => router.push(gate.href(continueItems.find((item) => item.movie.id === movie.id)?.href ?? titleHref({ kind: "movie", id: movie.id })))}
                  onRemove={removeFromContinue}
                />
              )}

              {home.status === "loading" && (
                <>
                  <MovieRow loading title="Top Picks" movies={[]} onSelectMovie={noop} />
                  <MovieRow loading title="Because you watched" movies={[]} onSelectMovie={noop} />
                  <MovieRow loading title="More for you" movies={[]} onSelectMovie={noop} />
                </>
              )}

              {home.status === "error" && (
                <MovieRow
                  title={`Top Picks for ${selectedProfile?.name ?? "You"}`}
                  movies={[]}
                  onSelectMovie={noop}
                  error={home.error?.message}
                  onRetry={home.retry}
                />
              )}

              {home.status === "ready" && recRows.length === 0 && (
                <div className="mx-4 md:mx-12 mb-8 md:mb-12">
                  <EmptyState title="Nothing to recommend yet." hint="Watch or rate a few titles." />
                </div>
              )}

              {home.status === "ready" &&
                recRows.map((row, index) => (
                  <MovieRow
                    key={row.key}
                    title={row.title}
                    movies={row.movies}
                    onSelectMovie={handleSelectMovie}
                    feedbackFor={feedback.viewFor}
                    onFeedback={onFeedback}
                    subtitle={
                      index === 0 && home.source === "cold_start"
                        ? "Popular right now. Rate a few titles to personalize."
                        : undefined
                    }
                    hasMore={index === 0 ? home.hasMore : undefined}
                    onLoadMore={index === 0 ? home.loadMore : undefined}
                    loadingMore={index === 0 ? home.loadingMore : undefined}
                    loadMoreFailed={index === 0 ? home.loadMoreFailed : undefined}
                  />
                ))}

              {top10.length > 0 && (
                <MovieRow
                  title="Top 10 Today"
                  movies={top10}
                  onSelectMovie={handleSelectMovie}
                  isTop10
                />
              )}

              {newReleases.length > 0 && (
                <MovieRow
                  title="New Releases"
                  movies={newReleases}
                  onSelectMovie={handleSelectMovie}
                  feedbackFor={feedback.viewFor}
                  onFeedback={onFeedback}
                />
              )}

              {genreRows.map((row) => (
                <MovieRow
                  key={row.title}
                  title={row.title}
                  movies={row.movies}
                  onSelectMovie={handleSelectMovie}
                  feedbackFor={feedback.viewFor}
                  onFeedback={onFeedback}
                />
              ))}

              <MovieRow
                title="All Movies"
                movies={visibleMovies}
                onSelectMovie={handleSelectMovie}
                feedbackFor={feedback.viewFor}
                onFeedback={onFeedback}
              />

              <Footer />
            </div>
          </>
        )}
      </main>

      {undo && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-[100] flex -translate-x-1/2 items-center gap-4 rounded-md border border-white/10 bg-[#1f1f1f] px-4 py-3 text-sm text-white shadow-xl"
        >
          <span>Removed &quot;{undo.movie.title}&quot; from Continue Watching</span>
          <button className="font-bold underline underline-offset-2" onClick={undoRemoval}>
            Undo
          </button>
        </div>
      )}

      <MovieDetailModal
        movie={selectedMovie}
        open={modalOpen}
        onOpenChange={setModalOpen}
        feedback={{ viewFor: feedback.viewFor, apply: feedback.apply }}
        onSelectMovie={handleSelectMovie}
      />
    </div>
  );
}

export default function BrowsePage() {
  return (
    <RequireAuth requireProfile>
      <BrowseContent />
    </RequireAuth>
  );
}
