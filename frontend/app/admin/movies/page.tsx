"use client";

import { Suspense } from "react";
import Link from "next/link";
import MovieTable from "@/components/admin/content/MovieTable";
import { Allowed, NoAccess, PageHeader, dangerButtonClass } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { Skeleton } from "@/components/ui/StateViews";

export default function MoviesPage() {
  const { can } = useAdminMe();
  if (!can("content:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Movies" actions={<Allowed permission="content:write"><Link href="/admin/movies/new" className={dangerButtonClass}>New movie</Link></Allowed>} />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}><MovieTable /></Suspense>
    </>
  );
}
