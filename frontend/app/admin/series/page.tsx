"use client";

import { Suspense } from "react";
import Link from "next/link";
import SeriesTable from "@/components/admin/content/SeriesTable";
import { Allowed, NoAccess, PageHeader, dangerButtonClass } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { Skeleton } from "@/components/ui/StateViews";

export default function SeriesPage() {
  const { can } = useAdminMe();
  if (!can("content:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Series" actions={<Allowed permission="content:write"><Link href="/admin/series/new" className={dangerButtonClass}>New series</Link></Allowed>} />
      <Suspense fallback={<Skeleton className="h-64 w-full" />}><SeriesTable /></Suspense>
    </>
  );
}
