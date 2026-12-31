"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { buttonClass } from "@/components/admin/ui";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError, type AdminError } from "@/lib/admin/errors";
import { formatCount, formatPaise } from "@/lib/admin/format";
import type { Summary } from "@/types/admin";

function Tile({ label, value, hint }: { label: string; value: string | null; hint?: string }) {
  return (
    <li className="min-w-0 rounded-lg border border-white/10 p-4">
      <p className="text-sm text-white/60">{label}</p>
      <p className="break-words text-2xl font-bold">{value ?? <span className="text-base font-normal text-white/50">Unavailable</span>}</p>
      {value !== null && hint && <p className="text-xs text-white/50">{hint}</p>}
    </li>
  );
}

export function Tiles({ range, tick }: { range: Record<string, string>; tick: number }) {
  const { data, error, reload } = useAsyncData((signal) => adminApi.analytics<Summary>("summary", range, signal), [JSON.stringify(range)]);
  const seen = useRef(tick);
  useEffect(() => {
    if (seen.current !== tick) {
      seen.current = tick;
      reload();
    }
  }, [tick, reload]);

  if (error) return <ErrorState message={describeError(error as AdminError)} onRetry={reload} />;
  if (!data) return <Skeleton className="h-28 w-full" />;
  const s = data.data;
  const n = (v: number | undefined | null) => (v === undefined || v === null ? null : formatCount(v));
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
      <Tile label="Total users" value={n(s.users?.total)} hint={`+${s.users?.newInRange} in range`} />
      <Tile label="Active users" value={n(s.users?.activeInRange)} hint={`${s.users?.activeNow} active now`} />
      <Tile label="Views" value={n(s.views?.total)} hint={`${s.views?.perDayAvg} per day`} />
      <Tile label="Watchlist adds" value={n(s.watchlistAdds)} />
      <Tile label="Active subscriptions" value={n(s.subscriptions?.active)} hint={`${s.subscriptions?.pastDue} past due`} />
      <Tile label="Revenue" value={s.revenue ? formatPaise(s.revenue.total) : null} hint={s.revenue?.includesSimulated ? "Includes simulated payments" : undefined} />
      <Tile label="Failed payments" value={n(s.failedPayments?.total)} />
    </ul>
  );
}

export function System() {
  const { data, error, reload } = useAsyncData((signal) => adminApi.health(signal), []);
  if (error) return <ErrorState message={describeError(error as AdminError)} onRetry={reload} />;
  if (!data) return <Skeleton className="h-16 w-full" />;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-white/10 p-4 text-sm text-white/70">
      <span>Drafts: {data.draftMovies} movies, {data.draftSeries} series, {data.draftEpisodes} episodes</span>
      <span>Active sessions: {data.activeSessions}</span>
      <span className={data.auditWriteFailures ? "text-red-400" : ""}>Audit write failures since restart: {data.auditWriteFailures}</span>
    </div>
  );
}

export function QuickLinks() {
  return (
    <div className="my-4 flex flex-wrap items-center gap-2">
      <p className="w-full text-white/60">Charts are available to admins.</p>
      <Link href="/admin/users" className={buttonClass}>Users</Link>
      <Link href="/admin/sessions" className={buttonClass}>Login activity</Link>
    </div>
  );
}
