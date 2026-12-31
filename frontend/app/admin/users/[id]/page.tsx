"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { Allowed, NoAccess, PageHeader, buttonClass } from "@/components/admin/ui";
import { ActiveToggle, ChangeRole, SignOutEverywhere, useCanActOn } from "@/components/admin/users/UserActions";
import { Billing, Overview, Sessions } from "@/components/admin/users/UserTabs";
import ProfileCards from "@/components/admin/users/ProfileCards";
import { RoleBadge, StatusBadge } from "@/components/admin/users/badges";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError } from "@/lib/admin/errors";
import { formatDay } from "@/lib/admin/format";
import type { Permission } from "@/lib/admin/permissions";
import type { AdminUserDetail } from "@/types/admin";

const TABS: { key: string; label: string; permission: Permission }[] = [
  { key: "overview", label: "Overview", permission: "users:read" },
  { key: "sessions", label: "Sessions", permission: "sessions:read" },
  { key: "profiles", label: "Profiles", permission: "users:read" },
  { key: "billing", label: "Billing", permission: "billing:read" },
];

function Detail({ user, reload }: { user: AdminUserDetail; reload: () => void }) {
  const { me, can } = useAdminMe();
  const canAct = useCanActOn(user);
  const [tab, setTab] = useState("overview");
  const [version, setVersion] = useState(0); // remounts the open tab after an account action
  const changed = () => {
    setVersion((n) => n + 1);
    reload();
  };
  return (
    <>
      <PageHeader
        title={user.name}
        description={`${user.email} · member since ${formatDay(user.createdAt)}`}
        actions={
          <>
            <Allowed permission="audit:read"><Link href={`/admin/audit?targetType=user&targetId=${user.id}`} className={buttonClass}>Audit trail</Link></Allowed>
            <ActiveToggle user={user} onDone={changed} />
            <SignOutEverywhere user={user} onDone={changed} />
            <ChangeRole user={user} onDone={changed} />
          </>
        }
      />
      <p className="mb-4 flex flex-wrap items-center gap-2">
        <RoleBadge role={user.role} />
        <StatusBadge active={user.isActive} />
        {!canAct && <span className="text-sm text-white/50">{me.id === user.id ? "You cannot change your own account here." : "This account has an equal or higher role than yours."}</span>}
      </p>
      {/* A tab fetches only when opened: each view of sessions or billing is written to the audit log. */}
      <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-white/10">
        {TABS.filter((t) => can(t.permission)).map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`min-h-11 border-b-2 px-4 text-sm ${tab === t.key ? "border-red-600 font-medium" : "border-transparent text-white/60 hover:text-white"}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" key={`${tab}-${version}`}>
        {tab === "overview" && <Overview user={user} canAct={canAct} onSaved={reload} />}
        {tab === "sessions" && <Sessions userId={user.id} canRevoke={canAct} />}
        {tab === "profiles" && <ProfileCards userId={user.id} canEdit={canAct} />}
        {tab === "billing" && <Billing userId={user.id} />}
      </div>
    </>
  );
}

export default function UserPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAdminMe();
  const { data, error, reload } = useAsyncData((signal) => adminApi.user(id, signal), [id], { enabled: can("users:read") });

  if (!can("users:read")) return <NoAccess />;
  return (
    <>
      <Link href="/admin/users" className="mb-3 inline-flex min-h-11 items-center text-sm text-white/60 hover:text-white">← All users</Link>
      {error ? (
        error.status === 404 || error.status === 400 ? <EmptyState title="User not found" /> : <ErrorState message={describeError(error)} onRetry={reload} />
      ) : data ? (
        <Detail key={data.id} user={data} reload={reload} />
      ) : (
        <Skeleton className="h-64 w-full" />
      )}
    </>
  );
}
