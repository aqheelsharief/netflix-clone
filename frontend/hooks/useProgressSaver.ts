"use client";

import { progressApi } from "@/lib/api/progressApi";
import { PLAYER_CONFIG } from "@/lib/playerConfig";
import type { ProgressPayload } from "@/lib/types";
import { useCallback, useEffect, useRef, useState } from "react";

export type SaveReason = "interval" | "pause" | "seeked" | "ended" | "hidden" | "exit" | "startover";
export type Snapshot = { positionSec: number; durationSec: number };

const URGENT: SaveReason[] = ["pause", "ended", "hidden", "exit", "startover"];
const KEEPALIVE: SaveReason[] = ["hidden", "exit"];

const readQueue = (key: string): ProgressPayload | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as ProgressPayload) : null;
  } catch {
    return null;
  }
};
const writeQueue = (key: string, payload: ProgressPayload | null) => {
  try {
    if (payload) localStorage.setItem(key, JSON.stringify(payload));
    else localStorage.removeItem(key);
  } catch {
    /* storage full or blocked: the retry timer still has it in memory */
  }
};

/*
| Sends playback progress to the server without ever hurting playback.
|  - one request at a time; while one is in flight only the LATEST position waits (older ones are useless)
|  - network down / 5xx / 429 / 401: the latest position is kept in localStorage and retried with backoff,
|    and immediately when the browser says "online". The server keeps whichever save has the newest
|    clientTs, so a late retry can never overwrite newer progress from another device.
|  - 403/404 (title no longer allowed / gone): stop sending.
*/
export function useProgressSaver({
  profileId,
  contentId,
  contentType = "movie",
  onFatal,
}: {
  profileId: string | undefined;
  contentId: string;
  contentType?: string;
  /** Called once when the server says this profile / title can no longer be saved (403, 404). */
  onFatal?: () => void;
}) {
  const [failures, setFailures] = useState(0); // consecutive failed saves
  const [online, setOnline] = useState(true);
  const onFatalRef = useRef(onFatal);
  onFatalRef.current = onFatal;
  const key = `pp:${profileId}:${contentType}:${contentId}`;

  const pending = useRef<ProgressPayload | null>(null);
  const inflight = useRef(false);
  const dead = useRef(false);
  const attempt = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSentPos = useRef<number | null>(null);
  const keyRef = useRef(key);
  keyRef.current = key;

  const handleFailure = useCallback((payload: ProgressPayload, status: number) => {
    if (status === 403 || status === 404) {
      if (!dead.current) onFatalRef.current?.();
      dead.current = true;
      writeQueue(keyRef.current, null);
      return;
    }
    const retryable = status === 0 || status >= 500 || status === 429;
    if (retryable || status === 401) {
      writeQueue(keyRef.current, payload); // survives a closed tab or a redirect to /login
    }
    setFailures((n) => n + 1);
    if (!retryable) return; // 401 / 400: the interceptor or the next login deals with it
    if (!pending.current || pending.current.clientTs < payload.clientTs) pending.current = payload;
    const delays = PLAYER_CONFIG.retryBackoffMs;
    const delay = delays[Math.min(attempt.current, delays.length - 1)];
    attempt.current += 1;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      void pump();
    }, delay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pump = useCallback(async () => {
    if (inflight.current || !pending.current || dead.current) return;
    const payload = pending.current;
    pending.current = null;
    inflight.current = true;
    try {
      await progressApi.put(payload);
      attempt.current = 0;
      setFailures(0);
      lastSentPos.current = payload.positionSec;
      const queued = readQueue(keyRef.current);
      if (queued && queued.clientTs <= payload.clientTs) writeQueue(keyRef.current, null);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status ?? 0;
      handleFailure(payload, status);
    } finally {
      inflight.current = false;
      if (pending.current && !retryTimer.current) void pump();
    }
  }, [handleFailure]);

  const report = useCallback(
    (snap: Snapshot, reason: SaveReason) => {
      if (!profileId || dead.current) return;
      if (!Number.isFinite(snap.durationSec) || snap.durationSec <= 0) return;
      if (!Number.isFinite(snap.positionSec) || snap.positionSec < 0) return;

      const now = Date.now();
      const urgent = URGENT.includes(reason);
      if (reason !== "startover" && snap.positionSec < 1) return;
      if (!urgent && lastSentPos.current !== null) {
        // Nothing moved since the last acknowledged save: skip.
        if (Math.abs(snap.positionSec - lastSentPos.current) < PLAYER_CONFIG.minDeltaSec) return;
      }

      const payload: ProgressPayload = {
        profileId,
        contentType,
        contentId,
        positionSec: Math.min(snap.positionSec, snap.durationSec),
        durationSec: snap.durationSec,
        clientTs: now,
      };

      if (KEEPALIVE.includes(reason)) {
        pending.current = null; // this one is newer than anything waiting
        progressApi.putKeepalive(payload).catch((e: { status?: number }) => handleFailure(payload, e?.status ?? 0));
        return;
      }
      pending.current = payload;
      // While a retry timer runs we wait for it (backoff), unless the browser just came back online.
      if (!retryTimer.current) void pump();
    },
    [profileId, contentType, contentId, handleFailure, pump],
  );

  // A position left over from an earlier visit (tab closed offline, token expired...): send it first.
  useEffect(() => {
    if (!profileId) return;
    dead.current = false;
    const queued = readQueue(key);
    if (queued && queued.profileId === profileId) {
      pending.current = queued;
      void pump();
    }
  }, [key, profileId, pump]);

  useEffect(() => {
    setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    const onOffline = () => setOnline(false);
    const onOnline = () => {
      setOnline(true);
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
      attempt.current = 0;
      void pump();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [pump]);

  // Offline when the browser says so, or when two saves in a row failed.
  return { report, offline: !online || failures >= 2 };
}
