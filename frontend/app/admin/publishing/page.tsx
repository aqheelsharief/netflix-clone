"use client";

import { Suspense, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import MovieTable from "@/components/admin/content/MovieTable";
import SeriesTable from "@/components/admin/content/SeriesTable";
import { NoAccess, PageHeader, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { Skeleton } from "@/components/ui/StateViews";

function Publishing() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const series = search.get("type") === "series";
  const openedBare = useRef(!search.toString());

  // Drafts first: that is what there is to publish. "All" stays one click away in the filter.
  useEffect(() => {
    if (openedBare.current) router.replace(`${pathname}?isPublished=false`);
    openedBare.current = false;
  }, [pathname, router]);

  return (
    <>
      <div className="mb-4 flex gap-2">
        {[false, true].map((isSeries) => (
          <button key={String(isSeries)} type="button" aria-pressed={series === isSeries} className={series === isSeries ? dangerButtonClass : buttonClass} onClick={() => router.replace(`${pathname}?isPublished=false${isSeries ? "&type=series" : ""}`)}>
            {isSeries ? "Series" : "Movies"}
          </button>
        ))}
      </div>
      {series ? <SeriesTable publishing /> : <MovieTable publishing />}
    </>
  );
}

export default function PublishingPage() {
  const { can } = useAdminMe();
  if (!can("content:write")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Publishing" description="Publishes immediately. Episodes are published from their series page." />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}><Publishing /></Suspense>
    </>
  );
}
