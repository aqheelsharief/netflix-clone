"use client";

import Navbar from "@/components/Navbar";
import RequireAuth from "@/components/RequireAuth";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";

type AccountShellProps = {
  title: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  children: ReactNode;
};

// Shared frame for the /account/* pages: navbar, auth guard, title.
export default function AccountShell({
  title,
  subtitle,
  backHref = "/account",
  backLabel = "Account",
  children,
}: AccountShellProps) {
  return (
    <RequireAuth>
      <div className="min-h-screen bg-[#141414] text-white">
        <Suspense fallback={<div className="h-16" />}>
          <Navbar />
        </Suspense>
        <main className="mx-auto w-full max-w-4xl px-4 pt-24 pb-16 sm:px-6">
          <Link
            href={backHref}
            className="mb-4 inline-flex items-center gap-1 text-sm text-white/60 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
            {backLabel}
          </Link>
          <h1 className="text-3xl font-bold">{title}</h1>
          {subtitle && <p className="mt-1 mb-8 text-white/60">{subtitle}</p>}
          {!subtitle && <div className="mb-8" />}
          {children}
        </main>
      </div>
    </RequireAuth>
  );
}
