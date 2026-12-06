"use client";

import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";
import { getApiError } from "@/lib/api/apiError";
import type { ApiErrorInfo } from "@/lib/types";

type State<T> = { data: T | null; error: ApiErrorInfo | null; loading: boolean };

/*
| The one data-loading pattern for the Task 5 pages and rows.
|   - `fetcher(signal)` runs again whenever `deps` change (put profileId in deps: a profile switch refetches).
|   - the previous request is aborted, and a late answer from it can never overwrite a newer one.
|   - `enabled: false` waits (e.g. no profile yet): nothing is requested, loading stays true.
|   - `reload()` refetches without clearing the data (the page keeps showing the old content while it loads).
| Errors come back as ApiErrorInfo (code, status, fields): branch on `error.code`, never on the message text.
*/
export function useAsyncData<T>(fetcher: (signal: AbortSignal) => Promise<T>, deps: DependencyList, { enabled = true }: { enabled?: boolean } = {}) {
  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: enabled });
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    // keep the old data while reloading the same thing; a dependency change (other series, other profile) clears it
    setState((prev) => ({ data: prev.data, error: null, loading: true }));
    fetcherRef
      .current(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ data, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isCancel(error)) return;
        setState({ data: null, error: getApiError(error), loading: false });
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, tick, ...deps]);

  // a changed dependency must not show the previous key's data under the new key
  const depsKey = JSON.stringify(deps);
  const lastKey = useRef(depsKey);
  useEffect(() => {
    if (lastKey.current !== depsKey) {
      lastKey.current = depsKey;
      setState({ data: null, error: null, loading: enabled });
    }
  }, [depsKey, enabled]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, reload, setData: (data: T | null) => setState((prev) => ({ ...prev, data })) };
}

const isCancel = (error: unknown) => {
  const e = error as { code?: string; name?: string };
  return e?.code === "ERR_CANCELED" || e?.name === "CanceledError" || e?.name === "AbortError";
};
