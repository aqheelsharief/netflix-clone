"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { inputClass } from "@/components/admin/fields";
import { Allowed, Badge, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useAdminAction } from "@/hooks/useAdminAction";
import { useAsyncData } from "@/hooks/useAsyncData";
import { adminApi } from "@/lib/api/adminApi";
import { describeError } from "@/lib/admin/errors";
import type { AdminProfile, MaturityLevel } from "@/types/admin";

const LEVELS: MaturityLevel[] = ["All", "7+", "13+", "16+", "18+"];

function EditProfile({ profile, onClose, onSaved }: { profile: AdminProfile; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(profile.name);
  const [level, setLevel] = useState<MaturityLevel>(profile.maturityLevel);
  const [isKids, setKids] = useState(profile.isKids);
  const action = useAdminAction();
  return (
    <Dialog open onOpenChange={(next) => !next && !action.pending && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-dvh overflow-y-auto bg-[#181818] text-white sm:max-w-md">
        <DialogHeader><DialogTitle className="text-lg">Edit profile</DialogTitle></DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            action.run(async () => {
              await adminApi.updateProfile(profile.id, { name: name.trim(), maturityLevel: level, isKids });
              return "Profile updated";
            }, () => {
              onSaved();
              onClose();
            });
          }}
        >
          <label className="block text-sm text-white/70">
            Name
            <input required maxLength={30} value={name} onChange={(e) => setName(e.target.value)} className={`${inputClass} mt-1`} />
          </label>
          {action.error?.fields?.name && <p role="alert" className="text-xs text-red-400">{action.error.fields.name}</p>}
          <label className="block text-sm text-white/70">
            Maturity rating
            <select value={level} onChange={(e) => setLevel(e.target.value as MaturityLevel)} className={`${inputClass} mt-1`}>
              {LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" checked={isKids} onChange={(e) => setKids(e.target.checked)} /> Kids profile
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass} onClick={onClose} disabled={action.pending}>Cancel</button>
            <button type="submit" className={dangerButtonClass} disabled={!name.trim() || action.pending}>{action.pending ? "Saving…" : "Save"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function ProfileCards({ userId, canEdit }: { userId: string; canEdit: boolean }) {
  const { data, error, loading, reload } = useAsyncData((signal) => adminApi.userProfiles(userId, signal), [userId]);
  const [editing, setEditing] = useState<AdminProfile | null>(null);

  if (error) return <ErrorState message={describeError(error)} onRetry={reload} />;
  if (!data) return loading ? <Skeleton className="h-24 w-full" /> : null;
  if (!data.length) return <EmptyState title="No profiles" />;
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.map((p) => (
          <li key={p.id} className="rounded-lg border border-white/10 p-4">
            <p className="break-words font-medium">{p.name}</p>
            <p className="mt-1 flex flex-wrap gap-2">
              <Badge>Rating {p.maturityLevel}</Badge>
              {p.isKids && <Badge tone="blue">Kids</Badge>}
              {!p.isActive && <Badge tone="red">Removed</Badge>}
            </p>
            {canEdit && (
              <Allowed permission="profiles:write">
                <button type="button" className={`${buttonClass} mt-3`} onClick={() => setEditing(p)}>Edit</button>
              </Allowed>
            )}
          </li>
        ))}
      </ul>
      {editing && <EditProfile key={editing.id} profile={editing} onClose={() => setEditing(null)} onSaved={reload} />}
    </>
  );
}
