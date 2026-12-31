"use client";

import { useRef, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { describeError, toAdminError, type AdminError } from "@/lib/admin/errors";

/*
| The one way an admin screen changes something: no double submit, the same toasts everywhere, and a 403
| re-checks /admin/me so a demotion is noticed at once. STEP_UP and field errors are left to the form.
*/
export function useAdminAction() {
  const toast = useToast();
  const { refresh } = useAdminMe();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AdminError | null>(null);

  const run = async (task: () => Promise<string | void>, done?: () => void) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const message = await task();
      if (message) toast.success(message);
      done?.();
    } catch (cause) {
      const failed = toAdminError(cause);
      setError(failed);
      if (failed.code !== "STEP_UP_REQUIRED" && !failed.fields) toast.error(describeError(failed));
      if (failed.code === "FORBIDDEN") refresh();
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  return { run, pending, error, reset: () => setError(null) };
}
