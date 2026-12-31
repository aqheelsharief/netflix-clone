"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/context/Authcontext";
import { useToast } from "@/components/ui/Toast";
import { ErrorState } from "@/components/ui/StateViews";
import { adminApi } from "@/lib/api/adminApi";
import { describeError, isCancel, toAdminError, type AdminError } from "@/lib/admin/errors";
import type { AdminMe } from "@/types/admin";
import { AdminMeProvider } from "./AdminMeContext";
import AdminFrame from "./AdminFrame";

/*
| Nothing of the admin area is painted until the SERVER says who this is (GET /admin/me). The role saved in
| localStorage is never used to let someone in. The backend still checks every request on its own.
*/
export default function AdminGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const { user, loading } = useAuth() as { user: unknown; loading: boolean };
  const [me, setMe] = useState<AdminMe | null>(null);
  const [error, setError] = useState<AdminError | null>(null);
  const [tick, setTick] = useState(0);
  const loggedIn = !!user;

  useEffect(() => {
    if (!loading && !loggedIn) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [loading, loggedIn, pathname, router]);

  useEffect(() => {
    if (loading || !loggedIn) return;
    const controller = new AbortController();
    adminApi.me(controller.signal)
      .then((data) => {
        setMe(data);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || isCancel(cause)) return;
        const failed = toAdminError(cause);
        if (failed.status === 403) {
          setMe(null);
          toast.error("Admin access required");
          router.replace("/browse");
        } else if (failed.status !== 401) setError(failed);
      });
    return () => controller.abort();
  }, [loading, loggedIn, tick, router, toast]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  if (loggedIn && me) {
    return (
      <AdminMeProvider me={me} refresh={refresh}>
        <AdminFrame>{children}</AdminFrame>
      </AdminMeProvider>
    );
  }
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#141414] p-4">
      {error ? (
        <ErrorState message={describeError(error)} onRetry={refresh} />
      ) : (
        <div role="status" aria-label="Loading" className="h-10 w-10 animate-spin rounded-full border-4 border-white/20 border-t-red-600" />
      )}
    </div>
  );
}
