"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Film } from "lucide-react";
import { useAuth } from "@/context/Authcontext";

/*
| Wrapper of every admin series page: waits for the saved login, sends logged-out users to /login and shows a plain
| message to non-admins (the server refuses them anyway: this only avoids a screen full of 403s).
*/
export default function AdminShell({ title, subtitle, backHref = "/upload/series", backLabel = "All series", children }: { title: string; subtitle?: string; backHref?: string; backLabel?: string; children: ReactNode }) {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#141414]">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/20 border-t-red-600" />
      </div>
    );
  }
  if (user.role !== "admin") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#141414] text-white">
        <p>Admins only.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#141414] text-white">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#141414]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 md:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-600"><Film className="h-5 w-5" /></div>
            <div>
              <h1 className="text-xl font-bold">{title}</h1>
              {subtitle && <p className="text-xs text-white/40">{subtitle}</p>}
            </div>
          </div>
          <button type="button" onClick={() => router.push(backHref)} className="flex items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-sm transition-colors hover:bg-white/20">
            <ArrowLeft className="h-4 w-4" />
            {backLabel}
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 md:px-8">{children}</main>
    </div>
  );
}
