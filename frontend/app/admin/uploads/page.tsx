"use client";

import UploadManager from "@/components/admin/content/UploadManager";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";

export default function UploadsPage() {
  const { can } = useAdminMe();
  if (!can("content:write")) return <NoAccess />;
  return (
    <>
      <PageHeader title="Uploads" description="One upload at a time. The queue is lost if you leave or reload this page." />
      <UploadManager />
    </>
  );
}
