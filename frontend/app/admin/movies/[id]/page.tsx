"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import MovieForm from "@/components/admin/content/MovieForm";
import { Badge, NoAccess, PageHeader, buttonClass } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useAdminAction } from "@/hooks/useAdminAction";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError } from "@/lib/admin/errors";

export default function EditMoviePage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAdminMe();
  const { data, error, reload } = useAsyncData((signal) => adminApi.movie(id, signal), [id], { enabled: can("content:write") });
  const [hiding, setHiding] = useState(false);
  const action = useAdminAction();
  if (!can("content:write")) return <NoAccess />;

  const setPublished = (value: boolean) =>
    action.run(async () => {
      await adminApi.publishMovie(id, value);
      return value ? "Published" : "Unpublished";
    }, () => {
      setHiding(false);
      reload();
    });

  return (
    <>
      <Link href="/admin/movies" className="mb-3 inline-flex min-h-11 items-center text-sm text-white/60 hover:text-white">← All movies</Link>
      {error ? (
        error.status === 404 || error.status === 400 ? <EmptyState title="Movie not found" /> : <ErrorState message={describeError(error)} onRetry={reload} />
      ) : !data ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <>
          <PageHeader
            title={data.title}
            actions={
              <>
                <Badge tone={data.isPublished ? "green" : "grey"}>{data.isPublished ? "Published" : "Draft"}</Badge>
                <button type="button" className={buttonClass} disabled={action.pending} onClick={() => (data.isPublished ? setHiding(true) : setPublished(true))}>
                  {data.isPublished ? "Unpublish" : "Publish"}
                </button>
              </>
            }
          />
          {/* not keyed on the data: a publish must not wipe half-typed edits */}
          <MovieForm key={data.id} movie={data} onSaved={reload} />
          <ConfirmDialog open={hiding} title="Unpublish this movie?" description="Viewers stop seeing it immediately." confirmLabel="Unpublish" loading={action.pending} onCancel={() => setHiding(false)} onConfirm={() => setPublished(false)} />
        </>
      )}
    </>
  );
}
