import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-white/10 ${className}`} aria-hidden />;
}

export function EmptyState({ icon, title, hint }: { icon?: ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-white/15 px-6 py-10 text-center">
      {icon}
      <p className="font-medium text-white">{title}</p>
      {hint && <p className="max-w-sm text-sm text-white/60">{hint}</p>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-6 py-10 text-center"
    >
      <AlertTriangle className="h-6 w-6 text-red-400" />
      <p className="text-sm text-white/90">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded bg-white/15 px-4 py-2 text-sm font-medium text-white hover:bg-white/25"
        >
          Try again
        </button>
      )}
    </div>
  );
}
