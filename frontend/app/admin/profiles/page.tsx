"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { EmptyState, ErrorState } from "@/components/ui/StateViews";
import { NoAccess, PageHeader, buttonClass, selectClass } from "@/components/admin/ui";
import ProfileCards from "@/components/admin/users/ProfileCards";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError } from "@/lib/admin/errors";
import { rankOf } from "@/lib/roles";
import type { AdminUser } from "@/types/admin";

export default function ProfilesPage() {
  const { me, can } = useAdminMe();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [user, setUser] = useState<AdminUser | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(timer);
  }, [text]);

  const matches = useAsyncData((signal) => adminApi.users({ q, limit: "10" }, signal), [q], { enabled: q.length > 0 && !user && can("users:read") });

  if (!can("users:read")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Profiles" description="Find a user to see and edit their profiles." />
      {user ? (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <p className="min-w-0 break-all">{user.name} <span className="text-white/50">{user.email}</span></p>
            <Link href={`/admin/users/${user.id}`} className={buttonClass}>Open user</Link>
            <button type="button" className={buttonClass} onClick={() => setUser(null)}>Choose another</button>
          </div>
          <ProfileCards userId={user.id} canEdit={user.id !== me.id && me.rank > rankOf(user.role)} />
        </>
      ) : (
        <>
          <input type="search" aria-label="Search users" placeholder="Search name or email" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} className={`${selectClass} mb-3 sm:min-w-80`} />
          {!q ? (
            <EmptyState title="Search for a user to see their profiles" />
          ) : matches.error ? (
            <ErrorState message={describeError(matches.error)} onRetry={matches.reload} />
          ) : matches.data?.items.length === 0 ? (
            <EmptyState title="No users match" />
          ) : (
            <ul className="max-w-xl divide-y divide-white/10 rounded-lg border border-white/10 empty:hidden">
              {matches.data?.items.slice(0, 8).map((u) => (
                <li key={u.id}>
                  <button type="button" className="min-h-11 w-full px-4 py-2 text-left text-sm hover:bg-white/10" onClick={() => setUser(u)}>
                    <span className="font-medium">{u.name}</span> <span className="break-all text-white/50">{u.email}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
