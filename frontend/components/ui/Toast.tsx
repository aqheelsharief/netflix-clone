"use client";

import { CheckCircle2, Info, XCircle } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type ToastKind = "success" | "error" | "info";
/** Optional button on a toast (Undo). The toast lasts 6 s and pauses its timer on hover or focus. */
type ToastAction = { label: string; onClick: () => void };
type ToastOptions = { action?: ToastAction };
type ToastItem = { id: number; kind: ToastKind; message: string; action?: ToastAction };
type ToastApi = {
  success: (message: string, options?: ToastOptions) => void;
  error: (message: string, options?: ToastOptions) => void;
  info: (message: string, options?: ToastOptions) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

const DEFAULT_MS = 4500;
const ACTION_MS = 6000;

function ToastCard({ item, onDone }: { item: ToastItem; onDone: (id: number) => void }) {
  const total = item.action ? ACTION_MS : DEFAULT_MS;
  const remaining = useRef(total);
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const start = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    startedAt.current = Date.now();
    timer.current = setTimeout(() => onDone(item.id), remaining.current);
  }, [item.id, onDone]);

  const pause = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    remaining.current = Math.max(1000, remaining.current - (Date.now() - startedAt.current));
  }, []);

  useEffect(() => {
    start();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [start]);

  return (
    <div
      role={item.kind === "error" ? "alert" : "status"}
      onMouseEnter={pause}
      onMouseLeave={start}
      onFocus={pause}
      onBlur={start}
      className="pointer-events-auto flex w-full max-w-sm items-start gap-2 rounded-md border border-white/10 bg-[#1f1f1f] px-4 py-3 text-sm text-white shadow-xl"
    >
      {item.kind === "success" && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />}
      {item.kind === "error" && <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />}
      {item.kind === "info" && <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />}
      <span className="flex-1">{item.message}</span>
      {item.action && (
        <button
          type="button"
          className="ml-2 shrink-0 font-bold underline underline-offset-2 hover:text-white/80"
          onClick={() => {
            item.action?.onClick();
            onDone(item.id);
          }}
        >
          {item.action.label}
        </button>
      )}
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const done = useCallback((id: number) => setItems((current) => current.filter((t) => t.id !== id)), []);

  const push = useCallback((kind: ToastKind, message: string, options?: ToastOptions) => {
    const id = nextId.current++;
    setItems((current) => [...current.slice(-3), { id, kind, message, action: options?.action }]);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (m, o) => push("success", m, o),
      error: (m, o) => push("error", m, o),
      info: (m, o) => push("info", m, o),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 left-4 z-[100] flex flex-col items-end gap-2 sm:left-auto"
      >
        {items.map((t) => (
          <ToastCard key={t.id} item={t} onDone={done} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
