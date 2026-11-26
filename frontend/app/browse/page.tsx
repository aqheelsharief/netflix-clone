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
import { progressApi } from "@/lib/api/progressApi";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import { useToast } from "@/components/ui/Toast";
import { useRouter } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";

function NavbarWithSuspense() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#141414]" />}>
      <Navbar />
    </Suspense>
  );
}

function BrowseContent() {
  const { selectedProfile } = useAuth();
  const router = useRouter();
  const toast = useToast();

  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [movies, setMovies] = useState<Movie[]>([]);
  const [moviesLoading, setMoviesLoading] = useState(true);
  const [moviesError, setMoviesError] = useState("");

  const [recommended, setRecommended] = useState<Movie[]>([]);
  const [recommendationLoading, setRecommendationLoading] = useState(true);

  // Continue Watching: per profile, kept in sync with the server (other devices included).
  const [continueItems, setContinueItems] = useState<{ movie: Movie; percent: number }[]>([]);
  const [continueLoading, setContinueLoading] = useState(true);
  // "Remove" waits PLAYER_CONFIG.undoRemoveMs before telling the server, so Undo needs no endpoint.
  const [undo, setUndo] = useState<{ movie: Movie; percent: number } | null>(null);
  const removal = useRef<{ profileId: string; movieId: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const lastContinueFetch = useRef(0);
  const profileId: string | undefined = selectedProfile?._id;

  const loadContinue = useCallback(async () => {
    if (!profileId) return;
    lastContinueFetch.current = Date.now();
    try {
      const items = await progressApi.continueWatching(profileId);
      // The profile may have changed while waiting: ignore a late answer for another profile.
      if (profileId !== selectedProfileIdRef.current) return;
      setContinueItems(items.map((item) => ({ movie: toMovie(item.movie), percent: item.progress.percent })));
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
      await progressApi.removeFromContinue(pending.profileId, pending.movieId);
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
    () => Object.fromEntries(continueItems.map((item) => [item.movie.id, item.percent])),
    [continueItems],
  );

  const handleSelectMovie = (movie: Movie) => {
    setSelectedMovie(movie);
    setModalOpen(true);
  };

  const fetchMovies = useCallback(async () => {
    try {
      setMoviesLoading(true);
      setMoviesError("");
      const response = await axiosInstance.get("/movies", {
        params: { limit: 100 },
      });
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
  }, []);

  useEffect(() => {
    fetchMovies();
  }, [fetchMovies]);

  useEffect(() => {
    if (!selectedProfile) return;
    let cancelled = false;

    const fetchRecommendations = async () => {
      try {
        setRecommendationLoading(true);
        const response = await axiosInstance.get("/recommendations", {
          params: { profileId: selectedProfile._id },
        });
        if (cancelled) return;
        const list: ApiMovie[] = response.data?.movies || [];
        setRecommended(list.map(toMovie));
      } catch (error) {
        if (cancelled) return;
        console.error("Failed to fetch recommendations:", error);
        setRecommended([]);
      } finally {
        if (!cancelled) setRecommendationLoading(false);
      }
    };

    fetchRecommendations();
    // If the profile changes before the answer arrives, ignore the old answer.
    return () => {
      cancelled = true;
    };
  }, [selectedProfile]);

  // Everything below is built from the real movies in the database.
  const hero = useMemo(
    () =>
      movies.find((movie) => movie.isTop10) ??
      movies.find((movie) => movie.isNew) ??
      movies[0] ??
      null,
    [movies],
  );

  const top10 = useMemo(
    () => movies.filter((movie) => movie.isTop10).slice(0, 10),
    [movies],
  );

  const newReleases = useMemo(
    () => movies.filter((movie) => movie.isNew),
    [movies],
  );

  const genreRows = useMemo(() => {
    const byGenre = new Map<string, Movie[]>();
    for (const movie of movies) {
      for (const genre of movie.genres) {
        if (!byGenre.has(genre)) byGenre.set(genre, []);
        byGenre.get(genre)!.push(movie);
      }
    }
    return [...byGenre.entries()]
      .filter(([, list]) => list.length >= 2)
      .map(([title, list]) => ({ title, movies: list }));
  }, [movies]);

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
                  onSelectMovie={(movie) => router.push(`/watch/${movie.id}`)}
                  onRemove={removeFromContinue}
                />
              )}

              {recommendationLoading ? (
                <div className="mx-4 md:mx-12 mb-8 md:mb-12 h-40 rounded-md bg-white/5 animate-pulse" />
              ) : (
                recommended.length > 0 && (
                  <MovieRow
                    title={`Top Picks for ${selectedProfile?.name ?? "You"}`}
                    movies={recommended}
                    onSelectMovie={handleSelectMovie}
                  />
                )
              )}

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
                />
              )}

              {genreRows.map((row) => (
                <MovieRow
                  key={row.title}
                  title={row.title}
                  movies={row.movies}
                  onSelectMovie={handleSelectMovie}
                />
              ))}

              <MovieRow
                title="All Movies"
                movies={movies}
                onSelectMovie={handleSelectMovie}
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
