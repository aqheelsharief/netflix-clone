"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { readQuery, writeQuery, type TableQuery, type TableSpec } from "@/lib/admin/tableQuery";
import { isCancel, toAdminError, type AdminError } from "@/lib/admin/errors";
import type { Paged } from "@/types/admin";

type State<T> = { data: Paged<T> | null; error: AdminError | null; loading: boolean };

/** Server-side search, filter, sort and paging, with the state in the URL. `spec` and `fetcher` must be stable. */
export function useAdminTable<T>(spec: TableSpec, fetcher: (params: Record<string, string>, signal: AbortSignal) => Promise<Paged<T>>) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const query = readQuery(search, spec);
  const params = writeQuery(query, spec);
  const key = new URLSearchParams(params).toString();

  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);

  // Page switches that live in the URL but are not table filters: Publishing's type, Payments' tab.
  const kept = new URLSearchParams(["type", "tab"].flatMap((k) => (search.get(k) ? [[k, search.get(k)!]] : []))).toString();
  const go = useCallback((next: TableQuery) => {
    const qs = new URLSearchParams({ ...writeQuery(next, spec), ...Object.fromEntries(new URLSearchParams(kept)) }).toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [router, pathname, spec, kept]);

  useEffect(() => {
    const controller = new AbortController();
    setState((prev) => ({ ...prev, error: null, loading: true })); // old rows stay while the next page loads
    fetcher(Object.fromEntries(new URLSearchParams(key)), controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ data, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !isCancel(error)) setState((prev) => ({ ...prev, error: toAdminError(error), loading: false }));
      });
    return () => controller.abort();
  }, [key, tick, fetcher]);

  // The last row of the last page went away: jump back to the new last page.
  const totalPages = state.data?.pagination.totalPages ?? 0;
  useEffect(() => {
    if (!state.loading && totalPages > 0 && query.page > totalPages) go({ ...query, page: totalPages });
  });

  return {
    query,
    params,
    items: state.data?.items ?? null,
    pagination: state.data?.pagination ?? null,
    error: state.error,
    loading: state.loading,
    reload: useCallback(() => setTick((n) => n + 1), []),
    /** Anything except paging goes back to page 1. */
    update: (patch: Partial<TableQuery>) => go({ ...query, page: 1, ...patch }),
    reset: () => go({ ...query, page: 1, q: "", filters: {} }),
  };
}
