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

export type ErrorVariant = "notFound" | "restricted" | "generic";

/** Pages branch on the server's `code`, never on its message text. */
export const errorVariantOf = (error: { code?: string; status?: number } | null | undefined): ErrorVariant => {
  if (error?.code === "CONTENT_RESTRICTED") return "restricted";
  if (error?.code === "NOT_FOUND" || error?.status === 404) return "notFound";
  return "generic";
};

type ErrorStateProps = {
  /** Generic variant: the line shown. 5xx details are never passed here (friendly text only). */
  message?: string;
  onRetry?: () => void;
  /** notFound and restricted come from the server code (see errorVariantOf). Default "generic". */
  variant?: ErrorVariant;
  /** restricted: "Switch profile" action. */
  onSwitchProfile?: () => void;
  /** notFound: "Back" action. */
  onBack?: () => void;
  backLabel?: string;
};

const TEXT = {
  notFound: { title: "This title is not available", hint: "It may have been removed or is not published yet." },
  restricted: { title: "Not available on this profile", hint: "Switch to another profile to watch this." },
} as const;

const button = "rounded bg-white/15 px-4 py-2 text-sm font-medium text-white hover:bg-white/25";

export function ErrorState({ message, onRetry, variant = "generic", onSwitchProfile, onBack, backLabel = "Back to browse" }: ErrorStateProps) {
  if (variant === "notFound" || variant === "restricted") {
    const text = TEXT[variant];
    return (
      <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border border-white/15 bg-white/5 px-6 py-10 text-center">
        <AlertTriangle className="h-6 w-6 text-white/60" />
        <p className="font-medium text-white">{text.title}</p>
        <p className="max-w-sm text-sm text-white/60">{text.hint}</p>
        {variant === "restricted" && onSwitchProfile && (
          <button type="button" onClick={onSwitchProfile} className={button}>Switch profile</button>
        )}
        {variant === "notFound" && onBack && (
          <button type="button" onClick={onBack} className={button}>{backLabel}</button>
        )}
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-6 py-10 text-center"
    >
      <AlertTriangle className="h-6 w-6 text-red-400" />
      <p className="text-sm text-white/90">{message ?? "Something went wrong. Please try again."}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className={button}>
          Try again
        </button>
      )}
    </div>
  );
}
