"use client";

import type { ReactNode } from "react";
import { EmptyState } from "@/components/ui/StateViews";
import type { Permission } from "@/lib/admin/permissions";
import { useAdminMe } from "../shell/AdminMeContext";

export const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-white/10 px-4 text-sm font-medium text-white hover:bg-white/20 disabled:pointer-events-none disabled:opacity-40";
export const dangerButtonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-red-600 px-4 text-sm font-medium text-white hover:bg-red-700 disabled:pointer-events-none disabled:opacity-40";
export const selectClass = "min-h-11 w-full rounded-md border border-white/10 bg-[#111] px-3 text-base text-white outline-none focus:border-red-500/80 sm:w-auto sm:text-sm [color-scheme:dark]";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold">{title}</h1>
        {description && <p className="text-sm text-white/60">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Hides what the role cannot use. Courtesy only: the backend refuses it anyway. */
export function Allowed({ permission, children, fallback = null }: { permission: Permission; children: ReactNode; fallback?: ReactNode }) {
  return useAdminMe().can(permission) ? children : fallback;
}

/** For a whole page opened by URL without the right. */
export function NoAccess() {
  return <EmptyState title="No access" hint="Your role cannot open this page." />;
}

const TONES = {
  green: "border-green-500/40 bg-green-500/15 text-green-300",
  red: "border-red-500/40 bg-red-500/15 text-red-300",
  amber: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  blue: "border-sky-500/50 text-sky-300",
  grey: "border-white/20 text-white/70",
} as const;

export function Badge({ tone = "grey", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-block whitespace-nowrap rounded border px-2 py-0.5 text-xs ${TONES[tone]}`}>{children}</span>;
}
