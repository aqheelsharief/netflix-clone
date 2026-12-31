"use client";

import MovieForm from "@/components/admin/content/MovieForm";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";

export default function NewMoviePage() {
  const { can } = useAdminMe();
  if (!can("content:write")) return <NoAccess />;
  return (
    <>
      <PageHeader title="New movie" />
      <MovieForm />
    </>
  );
}
