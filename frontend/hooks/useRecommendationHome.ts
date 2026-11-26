"use client";

import axios from "axios";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { recommendationApi } from "@/lib/api/recommendationApi";
import { getApiError } from "@/lib/api/apiError";
import { useToast } from "@/components/ui/Toast";
import {
  appendDeduped,
  removeEverywhere,
  restoreAt,
  shouldRefetchOnFocus,
  visibleRows,
  type Removed,
} from "@/lib/recLogic";
import type { RecItem, RecRow, RecSource } from "@/lib/types";

type Status = "loading" | "ready" | "error";
type HomeError = { code?: string; message: string };

type State = {
  profileId: string | undefined;
  status: Status;
  rows: RecRow[];
  source: RecSource | null;
  snapshotId: string | null;
  nextPage: number | null;
  pagesLoaded: number;
  loadingMore: boolean;
  loadMoreFailed: boolean;
  error: HomeError | null;
};

const initial = (profileId: string | undefined): State => ({
  profileId,
  status: "loading",
  rows: [],
  source: null,
  snapshotId: null,
  nextPage: null,
  pagesLoaded: 0,
  loadingMore: false,
  loadMoreFailed: false,
  error: null,
});

const FOCUS_REFETCH_MS = 60_000;
const RATE_LIMIT_RETRY_MS = 3_000;

// Human text only: raw codes and status numbers never reach the screen.
const humanError = (code: string | undefined): string =>
  code === "RATE_LIMITED"
    ? "Lots of requests right now. Give it a moment, then try again."
    : "We couldn't load your recommendations.";

/*
| Loads the home rows and the continuation list. Rules (doc 5, section 3):
|  - state is keyed by profileId and derived on every render: a profile switch shows NOTHING of the previous profile
|  - a request counter + AbortController: only the latest request may write state
|  - client duplicate guard when appending pages; reset:true replaces instead of appending
|  - refetch on tab focus after 60 s, silently (old rows stay until the new ones arrive)
|  - one silent retry after RATE_LIMITED (3 s); everything else waits for the user's Retry
|  - rows hold RecItem objects only; nothing is stored in the browser
*/
export function useRecommendationHome(profileId: string | undefined) {
  const toast = useToast();
  const [state, setState] = useState<State>(() => initial(profileId));
  if (state.profileId !== profileId) setState(initial(profileId)); // derived reset, runs before effects
  const mine = state.profileId === profileId ? state : initial(profileId);

  const profileRef = useRef(profileId);
  profileRef.current = profileId;
  const stateRef = useRef(mine);
  stateRef.current = mine;
  const mountedRef = useRef(true);
  const requestId = useRef(0); // latest home request
  const epoch = useRef(0); // bumped on every home load: a late loadMore answer is then stale
  const homeController = useRef<AbortController | null>(null);
  const moreController = useRef<AbortController | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rateRetried = useRef(false);
  const lastFetchAt = useRef(0);
  const removed = useRef(new Map<string, Removed>());

  const stopTimers = () => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  };

  const load = useCallback(
    async (forProfile: string, { silent, rateRetry = false }: { silent: boolean; rateRetry?: boolean }) => {
      stopTimers();
      homeController.current?.abort();
      moreController.current?.abort();
      const controller = new AbortController();
      homeController.current = controller;
      const id = ++requestId.current;
      epoch.current++;
      removed.current.clear();
      if (!silent) setState(initial(forProfile));

      const stale = () => id !== requestId.current || !mountedRef.current || profileRef.current !== forProfile;
      try {
        const data = await recommendationApi.home(forProfile, controller.signal);
        if (stale()) return;
        lastFetchAt.current = Date.now();
        rateRetried.current = false;
        setState({
          profileId: forProfile,
          status: "ready",
          rows: data.rows,
          source: data.source,
          snapshotId: data.snapshotId,
          nextPage: data.nextPage,
          pagesLoaded: 0,
          loadingMore: false,
          loadMoreFailed: false,
          error: null,
        });
      } catch (error) {
        if (axios.isCancel(error) || stale()) return;
        const { code } = getApiError(error);
        if (silent && !rateRetry) return; // a quiet refresh that failed: keep what is on screen
        if (code === "RATE_LIMITED" && !rateRetried.current) {
          rateRetried.current = true; // one silent retry, still showing the skeleton
          retryTimer.current = setTimeout(() => void load(forProfile, { silent: true, rateRetry: true }), RATE_LIMIT_RETRY_MS);
          return;
        }
        setState((s) => (s.profileId === forProfile ? { ...s, status: "error", error: { code, message: humanError(code) } } : s));
      }
    },
    [],
  );

  // First load and every profile switch.
  useEffect(() => {
    mountedRef.current = true;
    rateRetried.current = false;
    if (profileId) void load(profileId, { silent: false });
    return () => {
      mountedRef.current = false;
      stopTimers();
      homeController.current?.abort();
      moreController.current?.abort();
    };
  }, [profileId, load]);

  // Back on the tab: refetch quietly, but only when the last fetch is older than a minute.
  useEffect(() => {
    if (!profileId) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (stateRef.current.status !== "ready") return;
      if (!shouldRefetchOnFocus(lastFetchAt.current, Date.now(), FOCUS_REFETCH_MS)) return;
      void load(profileId, { silent: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [profileId, load]);

  const retry = useCallback(() => {
    const forProfile = profileRef.current;
    if (!forProfile) return;
    rateRetried.current = false;
    void load(forProfile, { silent: false });
  }, [load]);

  const loadMore = useCallback(async () => {
    const forProfile = profileRef.current;
    const s = stateRef.current;
    if (!forProfile || s.status !== "ready" || s.loadingMore || s.nextPage == null || !s.snapshotId) return;
    const myEpoch = epoch.current;
    const controller = new AbortController();
    moreController.current = controller;
    setState((cur) => (cur.profileId === forProfile ? { ...cur, loadingMore: true, loadMoreFailed: false } : cur));
    const stale = () => myEpoch !== epoch.current || !mountedRef.current || profileRef.current !== forProfile;
    try {
      const data = await recommendationApi.page(forProfile, { snapshotId: s.snapshotId, page: s.nextPage }, controller.signal);
      if (stale()) return;
      if (data.reset) {
        // The snapshot expired: replace everything, never append to a list that no longer exists.
        lastFetchAt.current = Date.now();
        const hadMore = s.pagesLoaded > 0;
        setState({
          profileId: forProfile,
          status: "ready",
          rows: data.rows,
          source: data.source,
          snapshotId: data.snapshotId,
          nextPage: data.nextPage,
          pagesLoaded: 0,
          loadingMore: false,
          loadMoreFailed: false,
          error: null,
        });
        if (hadMore) toast.info("Recommendations refreshed");
        return;
      }
      setState((cur) => {
        if (cur.profileId !== forProfile) return cur;
        const { rows } = appendDeduped(cur.rows, data.items);
        return {
          ...cur,
          rows,
          snapshotId: data.snapshotId,
          nextPage: data.hasMore ? data.page + 1 : null,
          pagesLoaded: cur.pagesLoaded + 1,
          loadingMore: false,
        };
      });
    } catch (error) {
      if (axios.isCancel(error) || stale()) return;
      // Rows already shown stay; the tile turns into "Couldn't load more. Retry".
      setState((cur) => (cur.profileId === forProfile ? { ...cur, loadingMore: false, loadMoreFailed: true } : cur));
    }
  }, [toast]);

  /** Not interested / Already watched: the title leaves every row at once, its position is remembered. */
  const removeItem = useCallback((itemId: string) => {
    setState((cur) => {
      if (cur.profileId !== profileRef.current) return cur;
      const result = removeEverywhere(cur.rows, itemId);
      if (!result.removed) return cur;
      removed.current.set(itemId, result.removed);
      return { ...cur, rows: result.rows };
    });
  }, []);

  /** Undo: back to the remembered row and index. Nothing remembered (it was never in a row) = nothing to do. */
  const restoreItem = useCallback((target: { id: string }) => {
    setState((cur) => {
      if (cur.profileId !== profileRef.current) return cur;
      const memory = removed.current.get(target.id);
      if (!memory) return cur;
      removed.current.delete(target.id);
      return { ...cur, rows: restoreAt(cur.rows, memory) };
    });
  }, []);

  const rows = useMemo(() => visibleRows(mine.rows), [mine.rows]);
  const items = useMemo<RecItem[]>(() => mine.rows.flatMap((row) => row.items), [mine.rows]);
  return {
    status: mine.status,
    rows,
    items,
    source: mine.source,
    hasMore: mine.nextPage != null,
    loadMore,
    loadingMore: mine.loadingMore,
    loadMoreFailed: mine.loadMoreFailed,
    error: mine.error,
    retry,
    removeItem,
    restoreItem,
  };
}
