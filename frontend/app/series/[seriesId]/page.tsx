"use client";

import FeedbackButtons from "@/components/series/FeedbackButtons";
import EpisodeRow from "@/components/series/EpisodeRow";
import PageShell from "@/components/series/PageShell";
import WatchlistButton from "@/components/series/WatchlistButton";
import { EmptyState, ErrorState, Skeleton, errorVariantOf } from "@/components/ui/StateViews";
import { useAuth } from "@/context/Authcontext";
import { useAsyncData } from "@/hooks/useAsyncData";
import { seriesApi } from "@/lib/api/seriesApi";
import { usePlayGate } from "@/hooks/usePlayGate";
import { playButtonModel } from "@/lib/seriesPlay";
import { seasonHref, titleHref } from "@/lib/titles";
import { Play } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";

function SeriesContent() {
  const { seriesId } = useParams<{ seriesId: string }>();
  const { selectedProfile } = useAuth();
  const router = useRouter();
  const gate = usePlayGate(); // hook order: before any early return
  const profileId = selectedProfile?._id as string | undefined;
  const enabled = !!profileId && !!seriesId;

  const detail = useAsyncData((s) => seriesApi.get(profileId!, seriesId, s), [profileId, seriesId], { enabled });
  const similar = useAsyncData((s) => seriesApi.similar(profileId!, seriesId, s), [profileId, seriesId], { enabled });
  const series = detail.data?.series ?? null;

  // The user's pick wins; until then open on the season the server points at (resume, play target, else the first).
  const [picked, setPicked] = useState<{ seriesId: string; n: number } | null>(null);
  const defaultSeason = series?.resume?.seasonNumber ?? series?.playTarget?.seasonNumber ?? series?.seasons[0]?.seasonNumber ?? null;
  const seasonNumber = picked && picked.seriesId === seriesId ? picked.n : defaultSeason;

  const episodes = useAsyncData(
    (s) => seriesApi.seasonEpisodes(profileId!, seriesId, seasonNumber!, { limit: 100 }, s),
    [profileId, seriesId, seasonNumber],
    { enabled: enabled && seasonNumber != null },
  );

  if (detail.error) {
    return (
      <div className="mx-auto max-w-xl px-4 pt-28">
        <ErrorState
          variant={errorVariantOf(detail.error)}
          message={detail.error.message}
          onRetry={detail.reload}
          onBack={() => router.push("/browse")}
          onSwitchProfile={() => router.push("/profiles")}
        />
      </div>
    );
  }
  if (!series) {
    return (
      <div className="px-4 pt-24 md:px-12" aria-busy="true">
        <Skeleton className="h-[40vh] w-full" />
        <Skeleton className="mt-6 h-8 w-1/3" />
        <Skeleton className="mt-3 h-20 w-full max-w-2xl" />
      </div>
    );
  }

  const play = playButtonModel(series.resume, series.playTarget);
  const gated = play ? { label: gate.label(play.label), href: gate.href(play.href) } : null;
  const meta = [series.releaseYear, series.maturityRating, `${series.seasons.length} Season${series.seasons.length === 1 ? "" : "s"}`].filter(Boolean);

  return (
    <>
      <section className="relative min-h-[55vh]">
        {series.backdrop && <img src={series.backdrop} alt="" className="absolute inset-0 h-full w-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-t from-[#141414] via-[#141414]/60 to-black/30" />
        <div className="relative flex min-h-[55vh] flex-col justify-end gap-4 px-4 pb-10 pt-28 md:px-12">
          <h1 className="max-w-3xl text-4xl font-bold md:text-6xl">{series.title}</h1>
          <p className="text-sm text-white/70">{meta.join(" · ")}{series.genres.length ? ` · ${series.genres.join(", ")}` : ""}</p>
          <div className="flex flex-wrap gap-3">
            {play ? (
              <Link href={gated!.href} aria-disabled={gate.disabled} className="flex items-center gap-2 rounded bg-white px-6 py-2.5 font-semibold text-black hover:bg-white/80 aria-disabled:pointer-events-none aria-disabled:opacity-60">
                <Play className="h-5 w-5 fill-black" />
                {gated!.label}
              </Link>
            ) : (
              <button type="button" disabled className="rounded bg-white/30 px-6 py-2.5 font-semibold text-white/70">Coming soon</button>
            )}
            <WatchlistButton profileId={profileId!} id={series.id} kind="series" initial={series.inWatchlist} />
          </div>
          <FeedbackButtons key={`${profileId}-${series.id}`} profileId={profileId!} seriesId={series.id} />
          <p className="max-w-2xl text-white/90">{series.longDescription || series.description}</p>
          {series.cast.length > 0 && <p className="max-w-2xl text-sm text-white/60">Cast: {series.cast.join(", ")}</p>}
        </div>
      </section>

      <section className="px-4 py-8 md:px-12">
        {series.seasons.length === 0 ? (
          <EmptyState title="No episodes yet" hint="New episodes will show up here when they are released." />
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-semibold">Episodes</h2>
              <div role="tablist" aria-label="Seasons" className="flex flex-wrap gap-2">
                {series.seasons.map((s) => (
                  <button
                    key={s.id}
                    role="tab"
                    type="button"
                    aria-selected={s.seasonNumber === seasonNumber}
                    onClick={() => setPicked({ seriesId, n: s.seasonNumber })}
                    className={`rounded-full px-4 py-1 text-sm ${s.seasonNumber === seasonNumber ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}
                  >
                    {s.title || `Season ${s.seasonNumber}`}
                  </button>
                ))}
              </div>
              {seasonNumber != null && (
                <Link href={seasonHref(series.id, seasonNumber)} className="ml-auto text-sm text-white/60 underline hover:text-white">
                  Open season page
                </Link>
              )}
            </div>
            {episodes.error ? (
              <ErrorState variant={errorVariantOf(episodes.error)} message={episodes.error.message} onRetry={episodes.reload} onBack={() => router.push("/browse")} />
            ) : !episodes.data ? (
              <div aria-busy="true" className="space-y-3">
                {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
              </div>
            ) : episodes.data.items.length === 0 ? (
              <EmptyState title="No episodes in this season yet" />
            ) : (
              <ul className="max-w-4xl">{episodes.data.items.map((e) => <EpisodeRow key={e.id} episode={e} />)}</ul>
            )}
          </>
        )}
      </section>

      {similar.data && similar.data.items.length > 0 && (
        <section className="px-4 pb-12 md:px-12">
          <h2 className="mb-3 text-xl font-semibold">More like this</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6">
            {similar.data.items.map((s) => (
              <li key={s.id}>
                <Link href={titleHref(s)} className="block overflow-hidden rounded bg-white/10 hover:ring-2 hover:ring-white">
                  <img src={s.poster} alt={s.title} className="aspect-[2/3] w-full object-cover" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export default function SeriesPage() {
  return (
    <PageShell>
      <SeriesContent />
    </PageShell>
  );
}
