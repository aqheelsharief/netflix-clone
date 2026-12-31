"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X } from "lucide-react";
import { Dialog as Drawer } from "@base-ui/react/dialog";
import { useAuth } from "@/context/Authcontext";
import { NAV } from "@/lib/admin/permissions";
import { useAdminMe } from "./AdminMeContext";

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { can } = useAdminMe();
  return (
    <nav aria-label="Admin" className="space-y-5 p-3">
      {NAV.map(({ group, items }) => {
        const allowed = items.filter((item) => can(item.permission));
        if (!allowed.length) return null;
        return (
          <div key={group}>
            <p className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-white/40">{group}</p>
            {allowed.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center rounded-md px-3 text-sm ${active ? "bg-red-600 font-medium text-white" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

export default function AdminFrame({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { logout } = useAuth() as { logout: () => Promise<void> };
  const { me } = useAdminMe();
  const [open, setOpen] = useState(false);

  const signOut = async () => {
    await logout();
    router.push("/login");
  };

  return (
    <div className="min-h-dvh bg-[#141414] text-white lg:pl-60">
      <aside className="fixed inset-y-0 left-0 hidden w-60 overflow-y-auto border-r border-white/10 lg:block">
        <p className="px-6 pt-5 text-lg font-bold text-red-600">Admin</p>
        <NavList />
      </aside>

      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-white/10 bg-[#141414]/95 px-4 py-2 backdrop-blur sm:px-6">
        <Drawer.Root open={open} onOpenChange={setOpen}>
          <Drawer.Trigger aria-label="Open menu" className="-ml-2 flex size-11 items-center justify-center rounded-md hover:bg-white/10 lg:hidden">
            <Menu className="size-5" />
          </Drawer.Trigger>
          <Drawer.Portal>
            <Drawer.Backdrop className="fixed inset-0 z-40 bg-black/60" />
            <Drawer.Popup className="fixed inset-y-0 left-0 z-50 w-64 overflow-y-auto border-r border-white/10 bg-[#181818] text-white outline-none">
              <div className="flex items-center justify-between pl-6 pr-2 pt-2">
                <Drawer.Title className="text-lg font-bold text-red-600">Admin</Drawer.Title>
                <Drawer.Close aria-label="Close menu" className="flex size-11 items-center justify-center rounded-md hover:bg-white/10">
                  <X className="size-5" />
                </Drawer.Close>
              </div>
              <NavList onNavigate={() => setOpen(false)} />
            </Drawer.Popup>
          </Drawer.Portal>
        </Drawer.Root>
        <span className="rounded border border-white/20 px-2 py-0.5 text-xs capitalize text-white/70">{me.role}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-white/50">{me.email}</span>
        <Link href="/browse" className="flex min-h-11 items-center rounded-md px-2 text-sm text-white/70 hover:text-white">Back to site</Link>
        <button type="button" onClick={signOut} className="min-h-11 rounded-md px-2 text-sm text-white/70 hover:text-white">Sign out</button>
      </header>

      <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
