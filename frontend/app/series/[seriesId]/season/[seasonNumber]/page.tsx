"use client";

import EpisodeRow from "@/components/series/EpisodeRow";
import PageShell from "@/components/series/PageShell";
import { EmptyState, ErrorState, Skeleton, errorVariantOf } from "@/components/ui/StateViews";
import { useAuth } from "@/context/Authcontext";
import { useAsyncData } from "@/hooks/useAsyncData";
import { seriesApi } from "@/lib/api/seriesApi";
import { seasonHref } from "@/lib/titles";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

function SeasonContent() {
  const params = useParams<{ seriesId: string; seasonNumber: string }>();
  const { seriesId } = params;
  const seasonNumber = Number(params.seasonNumber);
  const { selectedProfile } = useAuth();
  const router = useRouter();
  const profileId = selectedProfile?._id as string | undefined;
  const valid = Number.isInteger(seasonNumber) && seasonNumber > 0;
  const enabled = !!profileId && !!seriesId && valid;

  const eps = useAsyncData((s) => seriesApi.seasonEpisodes(profileId!, seriesId, seasonNumber, { limit: 100 }, s), [profileId, seriesId, seasonNumber], { enabled });
  const info = useAsyncData((s) => seriesApi.get(profileId!, seriesId, s), [profileId, seriesId], { enabled });

  if (!valid) {
    return (
      <div className="mx-auto max-w-xl px-4 pt-28">
        <ErrorState variant="notFound" onBack={() => router.push(`/series/${seriesId}`)} backLabel="Back to series" />
      </div>
    );
  }
  const err = eps.error ?? info.error;
  if (err) {
    return (
      <div className="mx-auto max-w-xl px-4 pt-28">
        <ErrorState
          variant={errorVariantOf(err)}
          message={err.message}
          onRetry={() => { eps.reload(); info.reload(); }}
          onBack={() => router.push(`/series/${seriesId}`)}
          backLabel="Back to series"
          onSwitchProfile={() => router.push("/profiles")}
        />
      </div>
    );
  }

  const series = info.data?.series;
  const season = eps.data?.season;
  const others = series?.seasons ?? [];

  return (
    <div className="px-4 pb-12 pt-24 md:px-12">
      <Link href={`/series/${seriesId}`} className="mb-4 inline-flex items-center gap-1 text-sm text-white/70 hover:text-white">
        <ChevronLeft className="h-4 w-4" />
        {series?.title ?? "Back to series"}
      </Link>
      {!season ? (
        <div aria-busy="true" className="space-y-3">
          <Skeleton className="h-9 w-1/3" />
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      ) : (
        <>
          <h1 className="text-3xl font-bold">{season.title || `Season ${season.seasonNumber}`}</h1>
          {season.description && <p className="mt-2 max-w-2xl text-white/70">{season.description}</p>}
          {others.length > 1 && (
            <nav aria-label="Seasons" className="mt-4 flex flex-wrap gap-2">
              {others.map((s) => (
                <Link
                  key={s.id}
                  href={seasonHref(seriesId, s.seasonNumber)}
                  aria-current={s.seasonNumber === season.seasonNumber ? "page" : undefined}
                  className={`rounded-full px-4 py-1 text-sm ${s.seasonNumber === season.seasonNumber ? "bg-white text-black" : "bg-white/10 hover:bg-white/20"}`}
                >
                  {s.title || `Season ${s.seasonNumber}`}
                </Link>
              ))}
            </nav>
          )}
          <div className="mt-6 max-w-4xl">
            {eps.data!.items.length === 0 ? (
              <EmptyState title="No episodes in this season yet" />
            ) : (
              <ul>{eps.data!.items.map((e) => <EpisodeRow key={e.id} episode={e} />)}</ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function SeasonPage() {
  return (
    <PageShell>
      <SeasonContent />
    </PageShell>
  );
}
