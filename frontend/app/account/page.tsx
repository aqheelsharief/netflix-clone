"use client";

import AccountShell from "@/components/account/AccountShell";
import { useAuth } from "@/context/Authcontext";
import { ChevronRight, CreditCard, MonitorSmartphone, ShieldCheck } from "lucide-react";
import Link from "next/link";

const LINKS = [
  {
    href: "/account/billing",
    icon: CreditCard,
    title: "Billing & plan",
    hint: "Your plan, payment history, receipts and who is watching.",
  },
  {
    href: "/account/devices",
    icon: MonitorSmartphone,
    title: "Devices & sessions",
    hint: "See where you're signed in and sign out devices you don't recognise.",
  },
  {
    href: "/account/security",
    icon: ShieldCheck,
    title: "Security settings",
    hint: "Choose which sign-ins trigger an email alert, and change your password.",
  },
];

export default function AccountPage() {
  const { user } = useAuth();

  return (
    <AccountShell
      title="Account"
      subtitle={user ? `${user.name} · ${user.email}` : undefined}
      backHref="/browse"
      backLabel="Browse"
    >
      <ul className="space-y-3">
        {LINKS.map(({ href, icon: Icon, title, hint }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex items-center gap-4 rounded-lg bg-white/5 px-5 py-4 ring-1 ring-white/10 transition-colors hover:bg-white/10"
            >
              <Icon className="h-6 w-6 shrink-0 text-red-500" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{title}</span>
                <span className="block text-sm text-white/60">{hint}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-white/40" />
            </Link>
          </li>
        ))}
      </ul>
    </AccountShell>
  );
}
