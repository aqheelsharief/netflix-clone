"use client";

import AccountShell from "@/components/account/AccountShell";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/Authcontext";
import { getApiError } from "@/lib/api/apiError";
import { sessionsApi } from "@/lib/api/sessionsApi";
import { formatDateTime, timeAgo } from "@/lib/time";
import type { ActivityItem, ActivityStatus, DeviceType, SessionItem } from "@/lib/types";
import { Globe, LogOut, Monitor, Smartphone, Tablet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

const DEVICE_ICONS: Record<DeviceType, typeof Monitor> = {
  desktop: Monitor,
  mobile: Smartphone,
  tablet: Tablet,
  other: Globe,
};

const STATUS_LABEL: Record<ActivityStatus, { text: string; tone: string }> = {
  active: { text: "Active", tone: "text-green-400" },
  signed_out: { text: "Signed out", tone: "text-white/60" },
  revoked: { text: "Ended remotely", tone: "text-amber-400" },
  expired: { text: "Expired", tone: "text-white/60" },
  failed: { text: "Failed attempt", tone: "text-red-400" },
  blocked: { text: "Blocked (too many attempts)", tone: "text-red-400" },
};

function DeviceIcon({ type, className }: { type: DeviceType; className?: string }) {
  const Icon = DEVICE_ICONS[type] ?? Globe;
  return <Icon className={className} aria-hidden />;
}

function DevicesContent() {
  const router = useRouter();
  const toast = useToast();
  const { logout } = useAuth();

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);

  const [target, setTarget] = useState<SessionItem | null>(null);
  const [confirmOthers, setConfirmOthers] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setStatus("loading");
    try {
      const [list, recent] = await Promise.all([sessionsApi.list(), sessionsApi.activity()]);
      setSessions(list);
      setActivity(recent);
      setStatus("ready");
    } catch (e) {
      // A silent refresh (window focus) that fails must not replace a working page with an error.
      if (silent) return;
      setError(getApiError(e, "Could not load your devices").message);
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load();
    // Sessions can be ended from another device: refetch when this tab regains focus.
    const onFocus = () => load(true);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [load]);

  const current = sessions.find((s) => s.isCurrent);
  const others = sessions.filter((s) => !s.isCurrent);

  const endSession = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const result = await sessionsApi.revoke(target.id);
      if (result.wasCurrent) {
        await logout();
        router.replace("/login?reason=revoked");
        return;
      }
      toast.success(`Signed out ${target.deviceLabel}`);
      setTarget(null);
      await load(true);
    } catch (e) {
      const info = getApiError(e, "Could not sign out that device");
      toast.error(info.message);
      // 404: it was already gone (ended elsewhere). Refresh so the list is truthful.
      if (info.code === "NOT_FOUND") {
        setTarget(null);
        await load(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const endOthers = async () => {
    setBusy(true);
    try {
      const { revokedCount } = await sessionsApi.revokeOthers();
      toast.success(
        revokedCount === 1 ? "Signed out 1 other device" : `Signed out ${revokedCount} other devices`,
      );
      setConfirmOthers(false);
      await load(true);
    } catch (e) {
      toast.error(getApiError(e, "Could not sign out other devices").message);
    } finally {
      setBusy(false);
    }
  };

  if (status === "loading") {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading devices">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  if (status === "error") {
    return <ErrorState message={error} onRetry={() => load()} />;
  }

  return (
    <div className="space-y-10">
      {/* ---------- this device ---------- */}
      <section aria-labelledby="this-device">
        <h2 id="this-device" className="mb-3 text-sm font-semibold uppercase tracking-wider text-white/50">
          This device
        </h2>
        {current ? (
          <div className="flex items-start gap-4 rounded-lg bg-white/5 p-5 ring-1 ring-red-600/60">
            <DeviceIcon type={current.deviceType} className="mt-1 h-8 w-8 shrink-0 text-white" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-lg font-semibold">{current.deviceLabel}</p>
                <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-bold">This device</span>
              </div>
              <p className="mt-1 text-sm text-white/70">
                {current.location} · {current.ipMasked}
              </p>
              <p className="mt-0.5 text-sm text-white/50">
                Signed in {formatDateTime(current.createdAt)} · Active {timeAgo(current.lastActiveAt)}
              </p>
            </div>
          </div>
        ) : (
          <EmptyState title="We couldn't find this device in your list" hint="Try refreshing the page." />
        )}
      </section>

      {/* ---------- other devices ---------- */}
      <section aria-labelledby="other-devices">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="other-devices" className="text-sm font-semibold uppercase tracking-wider text-white/50">
            Other devices ({others.length})
          </h2>
          {others.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmOthers(true)}
              className="inline-flex items-center gap-2 rounded bg-white/10 px-4 py-2 text-sm font-medium hover:bg-white/20"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              Sign out all other devices
            </button>
          )}
        </div>

        {others.length === 0 ? (
          <EmptyState
            title="You're not signed in anywhere else"
            hint="When you sign in on another device it will show up here."
          />
        ) : (
          <ul className="space-y-3">
            {others.map((s) => (
              <li
                key={s.id}
                className="flex flex-col gap-4 rounded-lg bg-white/5 p-4 ring-1 ring-white/10 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-start gap-4">
                  <DeviceIcon type={s.deviceType} className="mt-0.5 h-6 w-6 shrink-0 text-white/80" />
                  <div className="min-w-0">
                    <p className="font-medium">{s.deviceLabel}</p>
                    <p className="text-sm text-white/70">
                      {s.location} · {s.ipMasked}
                    </p>
                    <p className="text-sm text-white/50">
                      Active {timeAgo(s.lastActiveAt)} · Signed in {formatDateTime(s.createdAt)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTarget(s)}
                  className="self-start rounded border border-white/20 px-4 py-2 text-sm font-medium hover:bg-white/10 sm:self-center"
                >
                  Sign out
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---------- recent activity ---------- */}
      <section aria-labelledby="recent-activity">
        <h2 id="recent-activity" className="mb-3 text-sm font-semibold uppercase tracking-wider text-white/50">
          Recent sign-in activity
        </h2>
        {activity.length === 0 ? (
          <EmptyState title="No recent activity" />
        ) : (
          <ul className="divide-y divide-white/10 rounded-lg bg-white/5 ring-1 ring-white/10">
            {activity.map((a) => {
              const label = STATUS_LABEL[a.status] ?? STATUS_LABEL.signed_out;
              return (
                <li key={`${a.kind}-${a.id}`} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {a.deviceLabel}
                      {a.isCurrent && <span className="ml-2 text-xs text-red-400">(this device)</span>}
                    </p>
                    <p className="text-xs text-white/50">
                      {a.location} · {a.ipMasked}
                    </p>
                  </div>
                  <div className="text-xs sm:text-right">
                    <p className={label.tone}>{label.text}</p>
                    <p className="text-white/50">
                      {formatDateTime(a.at)}
                      {a.endedAt && a.status !== "active" ? ` → ${formatDateTime(a.endedAt)}` : ""}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={!!target}
        title="Sign out this device?"
        description={
          target ? (
            <>
              <strong className="text-white">{target.deviceLabel}</strong> ({target.location}) will be
              signed out the next time it contacts the server.
            </>
          ) : null
        }
        confirmLabel="Sign out"
        destructive
        loading={busy}
        onConfirm={endSession}
        onCancel={() => setTarget(null)}
      />

      <ConfirmDialog
        open={confirmOthers}
        title="Sign out all other devices?"
        description={`${others.length} other device${others.length === 1 ? "" : "s"} will be signed out. This device stays signed in.`}
        confirmLabel="Sign out others"
        destructive
        loading={busy}
        onConfirm={endOthers}
        onCancel={() => setConfirmOthers(false)}
      />
    </div>
  );
}

export default function DevicesPage() {
  return (
    <AccountShell
      title="Devices & sessions"
      subtitle="Where you're signed in. If you see something you don't recognise, sign it out and change your password."
    >
      <DevicesContent />
    </AccountShell>
  );
}
