"use client";

import { useState } from "react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import TypedConfirmDialog from "@/components/admin/ui/TypedConfirmDialog";
import { Allowed, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useAdminAction } from "@/hooks/useAdminAction";
import { adminApi } from "@/lib/api/adminApi";
import type { BulkRequest, BulkResult } from "@/types/admin";

/** Actions on the ticked rows. A partly failed run lists what failed and why, per item. */
export default function BulkBar({ type, ids, names, canDelete = true, onDone, onClear }: {
  type: BulkRequest["type"]; ids: string[]; names: Record<string, string>; canDelete?: boolean; onDone: () => void; onClear: () => void;
}) {
  const [confirming, setConfirming] = useState<BulkRequest["action"] | null>(null);
  const [report, setReport] = useState<(BulkResult & { names: Record<string, string> }) | null>(null);
  const action = useAdminAction();

  const run = (what: BulkRequest["action"]) => {
    const known = { ...names };
    action.run(async () => {
      const result = await adminApi.bulkContent({ type, action: what, ids, ...(what === "delete" ? { confirm: "DELETE" as const } : {}) });
      if (result.failCount) setReport({ ...result, names: known });
      return result.failCount ? undefined : `${result.okCount} done`;
    }, () => {
      setConfirming(null);
      onClear();
      onDone();
    });
  };

  return (
    <>
      {ids.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/5 p-2">
          <span className="px-2 text-sm">{ids.length} selected</span>
          <button type="button" className={buttonClass} disabled={action.pending} onClick={() => run("publish")}>Publish</button>
          <button type="button" className={buttonClass} disabled={action.pending} onClick={() => setConfirming("unpublish")}>Unpublish</button>
          {canDelete && (
            <Allowed permission="content:delete">
              <button type="button" className={dangerButtonClass} disabled={action.pending} onClick={() => setConfirming("delete")}>Delete</button>
            </Allowed>
          )}
          <button type="button" className={buttonClass} onClick={onClear}>Clear</button>
        </div>
      )}
      <ConfirmDialog open={confirming === "unpublish"} title={`Unpublish ${ids.length} item(s)?`} description="Viewers stop seeing them immediately." confirmLabel="Unpublish" loading={action.pending} onCancel={() => setConfirming(null)} onConfirm={() => run("unpublish")} />
      <TypedConfirmDialog
        open={confirming === "delete"}
        title={`Delete ${ids.length} item(s)?`}
        description={type === "series" ? "Every season, episode and video file inside them is deleted too. This cannot be undone." : "Video files, watch progress and watchlist entries are removed too. This cannot be undone."}
        expectedText="DELETE"
        confirmLabel="Delete"
        pending={action.pending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => run("delete")}
      />
      <ConfirmDialog
        open={!!report}
        title={`${report?.okCount ?? 0} done, ${report?.failCount ?? 0} failed`}
        description={
          <span className="block max-h-60 overflow-y-auto">
            {report?.results.filter((r) => !r.ok).map((r) => (
              <span key={r.id} className="block py-1"><strong>{report.names[r.id] ?? r.id}</strong>: {r.message}</span>
            ))}
          </span>
        }
        confirmLabel="OK"
        onCancel={() => setReport(null)}
        onConfirm={() => setReport(null)}
      />
    </>
  );
}
