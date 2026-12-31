"use client";

import { useState } from "react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { Allowed, Badge, buttonClass } from "@/components/admin/ui";
import { inputClass } from "@/components/admin/fields";
import { useAdminAction } from "@/hooks/useAdminAction";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError } from "@/lib/admin/errors";
import { formatDateTime, formatDay, formatPaise } from "@/lib/admin/format";
import type { AdminSession, AdminUserDetail } from "@/types/admin";

const box = "rounded-lg border border-white/10 p-4";
const Fact = ({ label, value }: { label: string; value: string | number }) => (
  <div className="flex justify-between gap-3 py-1 text-sm">
    <dt className="text-white/50">{label}</dt>
    <dd className="min-w-0 break-words text-right">{value}</dd>
  </div>
);

function Note({ user, canAct, onSaved }: { user: AdminUserDetail; canAct: boolean; onSaved: () => void }) {
  const [note, setNote] = useState(user.adminNote);
  const action = useAdminAction();
  return (
    <Allowed permission="users:write">
      <form
        className={box}
        onSubmit={(e) => {
          e.preventDefault();
          action.run(() => adminApi.setNote(user.id, note.trim()), onSaved);
        }}
      >
        <label className="block text-sm font-medium">
          Admin note
          <textarea maxLength={500} rows={3} value={note} readOnly={!canAct} onChange={(e) => setNote(e.target.value)} className={`${inputClass} mt-2 font-normal`} />
        </label>
        {canAct && <button type="submit" className={`${buttonClass} mt-2`} disabled={action.pending || note.trim() === user.adminNote}>Save note</button>}
      </form>
    </Allowed>
  );
}

export function Overview({ user, canAct, onSaved }: { user: AdminUserDetail; canAct: boolean; onSaved: () => void }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <dl className={box}>
        <Fact label="Profiles" value={user.profileCount} />
        <Fact label="Registered" value={formatDateTime(user.createdAt)} />
        <Fact label="Last login" value={formatDateTime(user.lastLoginAt)} />
        {user.deactivatedAt && <Fact label="Deactivated" value={formatDateTime(user.deactivatedAt)} />}
        <Fact label="Password reset required" value={user.forcePasswordReset ? "Yes" : "No"} />
        <Fact label="Plan" value={user.planCode ?? "None"} />
        {user.subscriptionStatus && <Fact label="Subscription" value={user.subscriptionStatus} />}
        {user.renewsAt && <Fact label="Renews" value={formatDay(user.renewsAt)} />}
      </dl>
      <div className={box}>
        <h2 className="mb-2 text-sm font-medium">Last sign-ins</h2>
        {user.recentLogins.length === 0 ? (
          <p className="text-sm text-white/50">None recorded.</p>
        ) : (
          <ul className="divide-y divide-white/10 text-sm">
            {user.recentLogins.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{formatDateTime(l.at)}</span>
                <span className="text-white/60">{l.deviceLabel} · {l.ipMasked}</span>
                <Badge tone={l.success ? "green" : "red"}>{l.success ? "Success" : "Failed"}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Note user={user} canAct={canAct} onSaved={onSaved} />
    </div>
  );
}

export function Sessions({ userId, canRevoke }: { userId: string; canRevoke: boolean }) {
  const { data, error, reload } = useAsyncData((signal) => adminApi.userSessions(userId, signal), [userId]);
  const [target, setTarget] = useState<AdminSession | null>(null);
  const action = useAdminAction();

  if (error) return <ErrorState message={describeError(error)} onRetry={reload} />;
  if (!data) return <Skeleton className="h-24 w-full" />;
  if (!data.length) return <EmptyState title="No active sessions" />;
  return (
    <>
      <ul className="space-y-3">
        {data.map((s) => (
          <li key={s.id} className={`${box} flex flex-wrap items-center justify-between gap-3 text-sm`}>
            <div className="min-w-0">
              <p className="font-medium">{s.deviceLabel}</p>
              <p className="text-white/60">{s.browser} · {s.os} · {s.location} · IP (masked) {s.ipMasked}</p>
              <p className="text-white/40">Started {formatDateTime(s.createdAt)} · last active {formatDateTime(s.lastActiveAt)}</p>
            </div>
            {canRevoke && (
              <Allowed permission="sessions:revoke">
                <button type="button" className={buttonClass} onClick={() => setTarget(s)}>Revoke</button>
              </Allowed>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!target}
        destructive
        title="Revoke this session?"
        description={`${target?.deviceLabel ?? "The device"} will be signed out.`}
        confirmLabel="Revoke"
        loading={action.pending}
        onCancel={() => setTarget(null)}
        onConfirm={() =>
          target &&
          action.run(async () => {
            await adminApi.revokeSession(userId, target.id);
            return "Session revoked";
          }, () => {
            setTarget(null);
            reload();
          })
        }
      />
    </>
  );
}

export function Billing({ userId }: { userId: string }) {
  const { data, error, reload } = useAsyncData((signal) => adminApi.userBilling(userId, signal), [userId]);
  if (error) {
    if (error.status === 404) return <EmptyState title="Billing is not enabled in this build" />;
    return <ErrorState message={describeError(error)} onRetry={reload} />;
  }
  if (!data) return <Skeleton className="h-24 w-full" />;
  const payments = data.payments.slice(0, 20);
  return (
    <div className="space-y-4">
      <div className={box}>
        <h2 className="mb-2 text-sm font-medium">Subscriptions</h2>
        {data.subscriptions.length === 0 && <p className="text-sm text-white/50">No subscription.</p>}
        <ul className="divide-y divide-white/10 text-sm">
          {data.subscriptions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="capitalize">{s.planCode} · {formatPaise(s.priceSnapshotPaise)}</span>
              <span className="text-white/60">{formatDay(s.currentPeriodStart)} to {formatDay(s.currentPeriodEnd)}{s.cancelAtPeriodEnd ? " (cancels at end)" : ""}</span>
              <Badge tone={s.status === "active" ? "green" : "amber"}>{s.status}</Badge>
            </li>
          ))}
        </ul>
      </div>
      <div className={box}>
        <h2 className="mb-2 text-sm font-medium">Last payments (read-only)</h2>
        {payments.length === 0 && <p className="text-sm text-white/50">No payments.</p>}
        <ul className="divide-y divide-white/10 text-sm">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{formatDay(p.createdAt)}</span>
              <span className="capitalize">{p.planCode} · {formatPaise(p.amountPaise)}</span>
              <span className="flex flex-wrap gap-2">
                <Badge tone={p.status === "captured" ? "green" : p.status === "failed" ? "red" : "amber"}>{p.status}</Badge>
                <Badge tone="blue">{p.provider === "simulated" ? "Simulated" : p.provider}</Badge>
              </span>
              {p.failureCode && <span className="w-full text-white/50">{p.failureCode}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
