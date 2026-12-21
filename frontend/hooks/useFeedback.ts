"use client";

import axios from "axios";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { feedbackApi } from "@/lib/api/feedbackApi";
import { getApiError } from "@/lib/api/apiError";
import { useToast } from "@/components/ui/Toast";
import {
  NO_FEEDBACK,
  applyLocal,
  hiddenIdsOf,
  hidesTitle,
  toFlags,
  type FeedbackFlags,
} from "@/lib/recLogic";
import type { FeedbackAction, FeedbackView, RecItem } from "@/lib/types";

type Target = { id: string; kind?: "movie" | "series" }; // no kind = movie
type Options = {
  /** The page removes the title from its recommendation rows. */
  onHide?: (id: string) => void;
  /** The page puts it back (Undo, a clear, or a failed request). */
  onRestore?: (target: Target) => void;
};

type Store = { profileId: string | undefined; map: Map<string, FeedbackFlags>; loaded: boolean; busy: Set<string> };
const fresh = (profileId: string | undefined): Store => ({ profileId, map: new Map(), loaded: false, busy: new Set() });

const errorMessage = (error: unknown): string => {
  const { code } = getApiError(error);
  if (code === "CONTENT_RESTRICTED") return "Not available on this profile";
  if (code === "RATE_LIMITED") return "Slow down a bit";
  return "Couldn't save that. Please try again.";
};

const sameFlags = (a: FeedbackFlags | undefined, b: FeedbackFlags) => !!a && a.sentiment === b.sentiment && a.watched === b.watched;
const hides = (f: FeedbackFlags) => f.sentiment === "not_interested" || f.watched;

/*
| One hook owns the feedback state of the ACTIVE profile, so every card and the modal agree.
| The store is keyed by profileId and derived on every render, so the previous profile's marks are never
| shown, not even for one frame. Nothing is persisted in the browser.
*/
export function useFeedback(profileId: string | undefined, options: Options = {}) {
  const toast = useToast();
  const [store, setStore] = useState<Store>(() => fresh(profileId));
  if (store.profileId !== profileId) setStore(fresh(profileId)); // derived reset, runs before effects
  const mine = store.profileId === profileId ? store : fresh(profileId);

  const optionsRef = useRef(options);
  optionsRef.current = options;
  const profileRef = useRef(profileId);
  profileRef.current = profileId;
  const mapRef = useRef(mine.map);
  mapRef.current = mine.map;
  const inFlight = useRef(new Set<string>());

  // Load once per profile. Anything merged in from recommendation items before this arrives is kept.
  useEffect(() => {
    inFlight.current = new Set();
    if (!profileId) return;
    const controller = new AbortController();
    feedbackApi
      .list(profileId, controller.signal)
      .then((list) => {
        setStore((s) => {
          if (s.profileId !== profileId) return s;
          const map = new Map<string, FeedbackFlags>();
          for (const entry of list) map.set(entry.contentId, toFlags(entry));
          for (const [id, flags] of s.map) map.set(id, flags); // existing (fresher) entries win
          return { ...s, map, loaded: true };
        });
      })
      .catch((error) => {
        if (axios.isCancel(error)) return;
        // Without the list the marks are simply missing; the page keeps working.
        setStore((s) => (s.profileId === profileId ? { ...s, loaded: true } : s));
      });
    return () => controller.abort();
  }, [profileId]);

  const setFlags = useCallback((id: string, flags: FeedbackFlags, forProfile: string) => {
    setStore((s) => {
      if (s.profileId !== forProfile) return s;
      const map = new Map(s.map);
      map.set(id, flags);
      return { ...s, map };
    });
  }, []);

  const setBusy = useCallback((id: string, on: boolean, forProfile: string) => {
    setStore((s) => {
      if (s.profileId !== forProfile) return s;
      const busy = new Set(s.busy);
      if (on) busy.add(id);
      else busy.delete(id);
      return { ...s, busy };
    });
  }, []);

  /** Recommendation items carry their own feedback: the server value wins, no extra request needed. */
  const merge = useCallback(
    (items: RecItem[]) => {
      if (!profileId) return;
      setStore((s) => {
        if (s.profileId !== profileId) return s;
        let map: Map<string, FeedbackFlags> | null = null;
        for (const item of items) {
          if (!item.feedback || inFlight.current.has(item.id)) continue;
          const incoming = toFlags(item.feedback);
          if (sameFlags((map ?? s.map).get(item.id), incoming)) continue;
          map = map ?? new Map(s.map);
          map.set(item.id, incoming);
        }
        return map ? { ...s, map } : s;
      });
    },
    [profileId],
  );

  const apply = useCallback(
    async (target: Target, action: FeedbackAction): Promise<void> => {
      const forProfile = profileRef.current;
      if (!forProfile) return;
      const id = target.id;
      if (inFlight.current.has(id)) return; // one request per title at a time: no out-of-order answers
      inFlight.current.add(id);
      setBusy(id, true, forProfile);

      const before: FeedbackFlags = mapRef.current.get(id) ?? NO_FEEDBACK;
      const optimistic = applyLocal(before, action);
      setFlags(id, optimistic, forProfile);
      if (hidesTitle(action)) optionsRef.current.onHide?.(id);
      else if (action.startsWith("clear_") && !hides(optimistic)) optionsRef.current.onRestore?.(target);

      try {
        const server = await feedbackApi.send(forProfile, id, action, target.kind ?? "movie");
        if (profileRef.current !== forProfile) return;
        setFlags(id, toFlags(server), forProfile);
        if (action === "not_interested") {
          toast.success("Got it, we'll show less like this", {
            action: { label: "Undo", onClick: () => void apply(target, "clear_sentiment") },
          });
        } else if (action === "already_watched") {
          toast.success("Marked as watched", {
            action: { label: "Undo", onClick: () => void apply(target, "clear_watched") },
          });
        } else if (action === "more_like_this") {
          toast.success("We'll show more like this. New picks appear next time you open Browse.");
        }
      } catch (error) {
        if (profileRef.current !== forProfile) return;
        setFlags(id, before, forProfile); // roll back
        if (hidesTitle(action)) optionsRef.current.onRestore?.(target);
        else if (action.startsWith("clear_") && hides(before)) optionsRef.current.onHide?.(id);
        toast.error(errorMessage(error));
      } finally {
        inFlight.current.delete(id);
        setBusy(id, false, forProfile);
      }
    },
    // apply refers to itself for Undo: toast / setters are stable, options live in a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setBusy, setFlags, toast],
  );

  const stateFor = useCallback((id: string): FeedbackFlags => mine.map.get(id) ?? NO_FEEDBACK, [mine.map]);
  const viewFor = useCallback(
    (id: string): FeedbackView => ({ ...(mine.map.get(id) ?? NO_FEEDBACK), busy: mine.busy.has(id) }),
    [mine.map, mine.busy],
  );
  /** Titles the catalog rows must hide: Not interested or Already watched. */
  const hiddenIds = useMemo(() => hiddenIdsOf(mine.map), [mine.map]);

  return { stateFor, viewFor, apply, merge, hiddenIds, loaded: mine.loaded };
}
