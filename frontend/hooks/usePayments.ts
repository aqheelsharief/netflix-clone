"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { billingApi } from "@/lib/api/billingApi";
import { mergePayments } from "@/lib/billing/dashboardState";
import type { Payment } from "@/lib/billing/types";

const LIMIT = 10;

/* Payment history, 10 per page. reload() refetches page 1; loadMore() appends the next page. */
export function usePayments() {
  const [items, setItems] = useState<Payment[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const seq = useRef(0);
  const itemsRef = useRef<Payment[]>([]);
  itemsRef.current = items;

  const fetchPage = useCallback(async (n: number) => {
    const mine = ++seq.current;
    setError(false);
    n === 1 ? setLoading(true) : setLoadingMore(true);
    try {
      const r = await billingApi.getPayments({ page: n, limit: LIMIT });
      if (mine !== seq.current) return;
      setItems(mergePayments(n === 1 ? [] : itemsRef.current, r));
      setPage(r.page);
      setHasMore(r.hasMore);
    } catch {
      if (mine === seq.current) setError(true);
    } finally {
      if (mine === seq.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => void fetchPage(1), [fetchPage]);

  return {
    items, hasMore, loading, loadingMore, error,
    reload: useCallback(() => fetchPage(1), [fetchPage]),
    loadMore: useCallback(() => (loadingMore ? undefined : fetchPage(page + 1)), [fetchPage, loadingMore, page]),
  };
}
