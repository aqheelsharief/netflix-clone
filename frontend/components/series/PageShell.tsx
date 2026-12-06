"use client";

import Footer from "@/components/Footer";
import Navbar from "@/components/Navbar";
import RequireAuth from "@/components/RequireAuth";
import type { ReactNode } from "react";
import { Suspense } from "react";

/** Navbar + auth guard + footer for the series pages (same frame as /browse). */
export default function PageShell({ children }: { children: ReactNode }) {
  return (
    <RequireAuth requireProfile>
      <div className="min-h-screen bg-[#141414] text-white">
        <Suspense fallback={<div className="h-16" />}>
          <Navbar />
        </Suspense>
        <main>{children}</main>
        <Footer />
      </div>
    </RequireAuth>
  );
}
