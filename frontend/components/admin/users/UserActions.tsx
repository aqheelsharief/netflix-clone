"use client";

import { useState } from "react";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { inputClass } from "@/components/admin/fields";
import TypedConfirmDialog from "@/components/admin/ui/TypedConfirmDialog";
import { Allowed, buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useAdminMe } from "@/components/admin/shell/AdminMeContext";
import { useAdminAction } from "@/hooks/useAdminAction";
import { adminApi } from "@/lib/api/adminApi";
import { rankOf, type Role } from "@/lib/roles";
import type { AdminUser } from "@/types/admin";

/** May the signed-in admin act on this account? Same rank rule as the backend, only to hide dead buttons. */
export function useCanActOn(target: { id: string; role: Role }) {
  const { me } = useAdminMe();
  return me.id !== target.id && me.rank > rankOf(target.role);
}

/** Deactivate / reactivate. Used by the list rows and the detail page. */
export function ActiveToggle({ user, onDone }: { user: AdminUser; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const action = useAdminAction();
  const allowed = useCanActOn(user);
  if (!allowed) return null;

  const close = () => {
    setOpen(false);
    setReason("");
  };
  const submit = () =>
    action.run(() => adminApi.setUserActive(user.id, !user.isActive, reason.trim()), () => {
      close();
      onDone();
    });

  return (
    <Allowed permission="users:write">
      <button type="button" className={buttonClass} onClick={() => setOpen(true)}>{user.isActive ? "Deactivate" : "Reactivate"}</button>
      {user.isActive ? (
        <TypedConfirmDialog
          open={open}
          title={`Deactivate ${user.name}?`}
          description="They will be signed out everywhere immediately and cannot log in."
          expectedText={user.email}
          confirmLabel="Deactivate"
          pending={action.pending}
          onConfirm={submit}
          onCancel={close}
        >
          <label className="block text-sm text-white/70">
            Reason (optional)
            <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputClass} mt-1`} />
          </label>
        </TypedConfirmDialog>
      ) : (
        <ConfirmDialog open={open} title={`Reactivate ${user.name}?`} description={`${user.email} will be able to log in again.`} confirmLabel="Reactivate" loading={action.pending} onConfirm={submit} onCancel={close} />
      )}
    </Allowed>
  );
}

export function SignOutEverywhere({ user, onDone }: { user: AdminUser; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const action = useAdminAction();
  const allowed = useCanActOn(user);
  if (!allowed) return null;
  return (
    <Allowed permission="sessions:revoke">
      <button type="button" className={buttonClass} onClick={() => setOpen(true)}>Sign out everywhere</button>
      <ConfirmDialog
        open={open}
        destructive
        title="Sign out everywhere?"
        description={`Every active session of ${user.email} will end.`}
        confirmLabel="Sign out"
        loading={action.pending}
        onCancel={() => setOpen(false)}
        onConfirm={() =>
          action.run(async () => `Signed out ${await adminApi.forceLogout(user.id)} session(s)`, () => {
            setOpen(false);
            onDone();
          })
        }
      />
    </Allowed>
  );
}

/** Superadmin only, and the server asks for the password again. It lives only in this component's state. */
export function ChangeRole({ user, onDone }: { user: AdminUser; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState("");
  const [password, setPassword] = useState("");
  const action = useAdminAction();
  const allowed = useCanActOn(user);
  if (!allowed) return null;

  const close = () => {
    setOpen(false);
    setRole("");
    setPassword("");
    action.reset();
  };
  const fieldError = action.error?.code === "STEP_UP_REQUIRED" ? "Wrong password." : action.error?.fields?.password;

  return (
    <Allowed permission="users:role">
      <button type="button" className={buttonClass} onClick={() => setOpen(true)}>Change role</button>
      <Dialog open={open} onOpenChange={(next) => !next && !action.pending && close()}>
        <DialogContent showCloseButton={false} className="max-h-dvh overflow-y-auto bg-[#181818] text-white sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg">Change role of {user.name}</DialogTitle>
            <DialogDescription className="text-white/70">Their sessions will end and they must log in again.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!role || !password) return;
              action.run(() => adminApi.changeRole(user.id, role, password), () => {
                close();
                onDone();
              });
            }}
          >
            <label className="block text-sm text-white/70">
              New role
              <select required value={role} onChange={(e) => setRole(e.target.value)} className={`${inputClass} mt-1`}>
                <option value="">Choose…</option>
                {["user", "support", "admin"].filter((r) => r !== user.role).map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label className="block text-sm text-white/70">
              Confirm with your password
              <input type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={!!fieldError} className={`${inputClass} mt-1`} />
            </label>
            {fieldError && <p role="alert" className="text-xs text-red-400">{fieldError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className={buttonClass} onClick={close} disabled={action.pending}>Cancel</button>
              <button type="submit" className={dangerButtonClass} disabled={!role || !password || action.pending}>{action.pending ? "Working…" : "Change role"}</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Allowed>
  );
}
