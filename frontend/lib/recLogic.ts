import type { FeedbackAction, FeedbackState, RecItem, RecRow, Sentiment } from "@/lib/types";

/*
| The pure parts of the recommendation hooks (no React, no network), so the rules that are easy to
| get wrong live in small functions that can be checked on their own.
*/

// ---------- rows ----------

export type Removed = { item: RecItem; rowKey: string; index: number };

/** Every id currently shown across all rows (the client-side duplicate guard). */
export const shownIds = (rows: RecRow[]): Set<string> => {
  const ids = new Set<string>();
  for (const row of rows) for (const item of row.items) ids.add(item.id);
  return ids;
};

/** Continuation pages are appended to the Top Picks row (the first row), dropping anything already shown. */
export const appendDeduped = (rows: RecRow[], incoming: RecItem[]): { rows: RecRow[]; added: number } => {
  if (rows.length === 0) return { rows, added: 0 };
  const seen = shownIds(rows);
  const fresh: RecItem[] = [];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      fresh.push(item);
    }
  }
  if (fresh.length === 0) return { rows, added: 0 };
  const [first, ...rest] = rows;
  return { rows: [{ ...first, items: [...first.items, ...fresh] }, ...rest], added: fresh.length };
};

/** Removes the id from every row and remembers where it was. Rows may end up empty: see visibleRows. */
export const removeEverywhere = (rows: RecRow[], id: string): { rows: RecRow[]; removed: Removed | null } => {
  let removed: Removed | null = null;
  const next = rows.map((row) => {
    const index = row.items.findIndex((item) => item.id === id);
    if (index === -1) return row;
    if (!removed) removed = { item: row.items[index], rowKey: row.key, index };
    return { ...row, items: row.items.filter((item) => item.id !== id) };
  });
  return removed ? { rows: next, removed } : { rows, removed: null };
};

/** Puts a removed item back at its row and index (clamped). Does nothing if it is already shown. */
export const restoreAt = (rows: RecRow[], removed: Removed): RecRow[] => {
  if (shownIds(rows).has(removed.item.id)) return rows;
  const target = rows.findIndex((row) => row.key === removed.rowKey);
  const at = target === -1 ? 0 : target;
  if (rows.length === 0) return rows;
  return rows.map((row, i) => {
    if (i !== at) return row;
    const items = [...row.items];
    items.splice(Math.min(removed.index, items.length), 0, removed.item);
    return { ...row, items };
  });
};

/** A row that lost all its items is hidden, not shown empty. */
export const visibleRows = (rows: RecRow[]): RecRow[] => rows.filter((row) => row.items.length > 0);

/** Refetch Browse on tab focus only when the last fetch is older than the threshold. */
export const shouldRefetchOnFocus = (lastFetchAt: number, now: number, thresholdMs = 60_000): boolean =>
  lastFetchAt > 0 && now - lastFetchAt > thresholdMs;

// ---------- feedback ----------

export const NO_FEEDBACK = Object.freeze({ sentiment: null as Sentiment, watched: false });
export type FeedbackFlags = { sentiment: Sentiment; watched: boolean };

/** The optimistic result of an action. not_interested and more_like_this replace each other. */
export const applyLocal = (prev: FeedbackFlags, action: FeedbackAction): FeedbackFlags => {
  switch (action) {
    case "not_interested":
      return { ...prev, sentiment: "not_interested" };
    case "more_like_this":
      return { ...prev, sentiment: "more_like_this" };
    case "already_watched":
      return { ...prev, watched: true };
    case "clear_sentiment":
      return { ...prev, sentiment: null };
    case "clear_watched":
      return { ...prev, watched: false };
  }
};

/** Actions that make a title leave the recommendation rows. */
export const hidesTitle = (action: FeedbackAction): boolean => action === "not_interested" || action === "already_watched";

/** What the menu sends when an option is chosen: choosing the selected one again clears it. */
export const toggleAction = (current: FeedbackFlags, option: "more_like_this" | "not_interested" | "already_watched"): FeedbackAction => {
  if (option === "already_watched") return current.watched ? "clear_watched" : "already_watched";
  return current.sentiment === option ? "clear_sentiment" : option;
};

/** Titles the catalog rows must not show: Not interested or Already watched. */
export const hiddenIdsOf = (map: Map<string, FeedbackFlags>): Set<string> => {
  const ids = new Set<string>();
  for (const [id, state] of map) if (state.sentiment === "not_interested" || state.watched) ids.add(id);
  return ids;
};

export const toFlags = (state: Pick<FeedbackState, "sentiment" | "watched">): FeedbackFlags => ({
  sentiment: state.sentiment ?? null,
  watched: !!state.watched,
});
