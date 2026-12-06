"use client";

import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// Same look as the movie upload page's admin-input / admin-label, as Tailwind classes (that page's styles are scoped to it).
export const inputClass =
  "w-full rounded-lg border border-white/10 bg-[#111] px-3.5 py-3 text-white outline-none transition-colors placeholder:text-white/25 focus:border-red-500/80 read-only:cursor-default disabled:opacity-60 [color-scheme:dark]";

export function Field({ label, error, hint, htmlFor, children, className }: { label: string; error?: string; hint?: string; htmlFor: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-2 block text-sm text-white/70">{label}</label>
      {children}
      {error ? (
        <p role="alert" id={`${htmlFor}-error`} className="mt-1 text-xs text-red-400">{error}</p>
      ) : (
        hint && <p className="mt-1 text-xs text-white/40">{hint}</p>
      )}
    </div>
  );
}

type Common = { id: string; label: string; error?: string; hint?: string; className?: string };

export function TextField({ id, label, error, hint, className, ...rest }: Common & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field htmlFor={id} label={label} error={error} hint={hint} className={className}>
      <input id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} className={cn(inputClass, error && "border-red-500/60")} {...rest} />
    </Field>
  );
}

export function TextAreaField({ id, label, error, hint, className, ...rest }: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field htmlFor={id} label={label} error={error} hint={hint} className={className}>
      <textarea id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} className={cn(inputClass, "min-h-[96px] resize-y", error && "border-red-500/60")} {...rest} />
    </Field>
  );
}

export function SelectField({ id, label, error, hint, className, children, ...rest }: Common & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field htmlFor={id} label={label} error={error} hint={hint} className={className}>
      <select id={id} className={cn(inputClass, error && "border-red-500/60")} {...rest}>{children}</select>
    </Field>
  );
}

export const primaryButton = "inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50";
export const ghostButton = "inline-flex items-center justify-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm text-white hover:bg-white/20 disabled:opacity-50";
