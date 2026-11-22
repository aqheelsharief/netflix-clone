import type { ReactNode } from "react";

// Frame for the public pages reached from an email (no navbar, no login needed).
export default function CenteredCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[#141414] text-white">
      <header className="px-4 py-5 md:px-12">
        <span className="select-none text-2xl font-bold tracking-tighter text-red-600 md:text-4xl">
          NETFLIX
        </span>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-6 pb-16 md:items-center md:pt-0">
        <div className="w-full max-w-md rounded-md bg-black/60 px-6 py-10 ring-1 ring-white/10 md:px-12 md:py-12">
          {children}
        </div>
      </main>
    </div>
  );
}
