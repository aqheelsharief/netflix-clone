import { redirect } from "next/navigation";

export default async function OldSeriesPage({ params }: { params: Promise<{ seriesId: string }> }) {
  redirect(`/admin/series/${encodeURIComponent((await params).seriesId)}`);
}
