"use client";

import { useRouter } from "next/navigation";
import SeriesForm from "@/components/admin/series/SeriesForm";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";

export default function NewSeriesPage() {
  const router = useRouter();
  const { can } = useAdminMe();
  if (!can("content:write")) return <NoAccess />;
  return (
    <>
      <PageHeader title="New series" description="Saved as a draft. Add seasons and episodes next." />
      <SeriesForm onSaved={(series) => router.push(`/admin/series/${series.id}`)} />
    </>
  );
}
