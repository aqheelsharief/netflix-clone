"use client";

import { useEffect, useState } from "react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { getApiError } from "@/lib/api/apiError";
import type { DeleteReport } from "@/lib/seriesTypes";

type Props = {
  open: boolean;
  /** "series", "season" or "episode": used in the wording. */
  noun: string;
  name: string;
  /** Calls the delete endpoint. First without cascade, then (after the second confirmation) with it. */
  run: (cascade: boolean) => Promise<DeleteReport>;
  onDeleted: (report: DeleteReport) => void;
  onClose: () => void;
};

/*
| The two-step delete (S10). Step 1 asks to delete. If the server answers 409 HAS_CHILDREN it reports what is inside
| and step 2 asks again, naming the counts. Only the second confirmation sends ?cascade=true.
*/
export default function CascadeDeleteDialog({ open, noun, name, run, onDeleted, onClose }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [counts, setCounts] = useState<{ seasons?: number; episodes?: number } | null>(null);

  useEffect(() => {
    if (open) setCounts(null);
  }, [open]);

  const finish = (report: DeleteReport) => {
    if (report.filesFailed > 0) toast.info(`Deleted, but ${report.filesFailed} video file(s) could not be removed. Run the sweep script later.`);
    else toast.success(`${noun[0].toUpperCase()}${noun.slice(1)} deleted`);
    onDeleted(report);
  };

  const confirm = async () => {
    setBusy(true);
    try {
      finish(await run(counts !== null));
    } catch (error) {
      const info = getApiError(error);
      if (info.code === "HAS_CHILDREN") {
        setCounts({ seasons: info.data?.seasons as number | undefined, episodes: info.data?.episodes as number | undefined });
      } else {
        toast.error(info.message);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const inside = counts
    ? [counts.seasons ? `${counts.seasons} season${counts.seasons === 1 ? "" : "s"}` : "", counts.episodes ? `${counts.episodes} episode${counts.episodes === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")
    : "";

  return (
    <ConfirmDialog
      open={open}
      destructive
      loading={busy}
      title={counts ? `Delete ${name} and everything in it?` : `Delete ${noun}?`}
      description={
        counts ? (
          <>This {noun} contains {inside || "other items"}. Deleting it also deletes their video files and every viewer&apos;s progress on them. This cannot be undone.</>
        ) : (
          <>&quot;{name}&quot; will be deleted. This cannot be undone.</>
        )
      }
      confirmLabel={counts ? "Delete everything" : "Delete"}
      onConfirm={confirm}
      onCancel={onClose}
    />
  );
}
