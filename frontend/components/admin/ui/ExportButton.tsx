"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { adminApi } from "@/lib/api/adminApi";
import { toAdminError, describeError } from "@/lib/admin/errors";
import { formatCount } from "@/lib/admin/format";
import type { Permission } from "@/lib/admin/permissions";
import type { Pagination } from "@/types/admin";
import { Allowed, buttonClass } from ".";

/** A failed blob request carries its JSON error inside the blob. */
const readError = async (error: unknown) => {
  const response = (error as { response?: { data?: unknown } }).response;
  if (response?.data instanceof Blob) {
    try {
      response.data = JSON.parse(await response.data.text());
    } catch {
      // not JSON: keep the generic message
    }
  }
  return toAdminError(error);
};

export default function ExportButton({ permission, path, table, personal = false }: {
  permission: Permission; path: string; table: { params: Record<string, string>; pagination: Pagination | null }; personal?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const total = table.pagination?.total ?? 0;

  const run = async () => {
    setAsking(false);
    setBusy(true);
    try {
      const { page, limit, ...filters } = table.params;
      const { blob, filename } = await adminApi.exportCsv(path, filters);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      const failed = await readError(cause);
      toast.error(failed.status === 413 ? "Too many rows to export. Narrow the filters." : describeError(failed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Allowed permission={permission}>
      <button type="button" className={buttonClass} disabled={busy || !total} onClick={() => (personal ? setAsking(true) : run())}>
        <Download className="size-4" />{busy ? "Exporting…" : "Export CSV"}
      </button>
      <ConfirmDialog open={asking} title={`Export ${formatCount(total)} row(s) to CSV?`} description="The file contains personal data. The export is recorded in the audit log." confirmLabel="Export" onCancel={() => setAsking(false)} onConfirm={run} />
    </Allowed>
  );
}
