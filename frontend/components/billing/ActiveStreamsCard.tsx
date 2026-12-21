"use client";
import { useEffect, useRef, useState } from "react";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { billingApi } from "@/lib/api/billingApi";
import { browserVisibility, createStreamsPoller } from "@/lib/billing/streamsPoller";
import type { StreamsOverview } from "@/lib/billing/types";
import { timeAgo } from "@/lib/time";

/* "Watching now". Polls every 15 s while the tab is visible; `reloadToken` changing forces a load (after a mutation). */
export default function ActiveStreamsCard({ reloadToken }: { reloadToken: number }) {
  const [data, setData] = useState<StreamsOverview | null>(null);
  const [failed, setFailed] = useState(false);
  const pollerRef = useRef<ReturnType<typeof createStreamsPoller> | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    const poller = createStreamsPoller({
      visibility: browserVisibility(),
      load: async () => {
        try {
          const d = await billingApi.getStreams(ctrl.signal);
          if (!ctrl.signal.aborted) {
            setData(d);
            setFailed(false);
          }
        } catch {
          if (!ctrl.signal.aborted) setFailed(true);
        }
      },
    });
    pollerRef.current = poller;
    poller.start();
    const clock = setInterval(() => tick((n) => n + 1), 30_000); // keeps "2 min ago" honest between polls
    return () => {
      ctrl.abort();
      poller.stop();
      clearInterval(clock);
      pollerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (reloadToken > 0) pollerRef.current?.refreshNow();
  }, [reloadToken]);

  return (
    <section aria-labelledby="streams-h" className="mt-8">
      <h2 id="streams-h" className="mb-1 text-xl font-semibold">Watching now</h2>
      {data === null && !failed ? (
        <div aria-busy="true" aria-label="Loading active streams" className="mt-3 space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
      ) : data === null ? (
        <ErrorState message="We could not load who is watching." onRetry={() => pollerRef.current?.refreshNow()} />
      ) : (
        <>
          <p className="mb-3 text-sm text-white/60">Using {data.streams.length} of {data.maxStreams} {data.maxStreams === 1 ? "screen" : "screens"}</p>
          {data.streams.length === 0 ? (
            <EmptyState title="Nothing is playing right now" />
          ) : (
            <ul className="space-y-2">
              {data.streams.map((s, i) => (
                <li key={`${s.profileName}-${s.deviceLabel}-${i}`} className="flex flex-col gap-1 rounded-lg bg-white/5 px-4 py-3 text-sm ring-1 ring-white/10 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0">
                    <span className="font-medium">{s.profileName}</span> <span className="text-white/60">on {s.deviceLabel}</span>
                    <span className="block truncate text-white/80">{s.contentTitle}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-white/60">
                    {s.isThisDevice && <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold text-white">This device</span>}
                    {timeAgo(s.lastSeenAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {failed && <p role="status" className="mt-2 text-xs text-amber-200">Could not refresh. Showing the last known list.</p>}
        </>
      )}
    </section>
  );
}
