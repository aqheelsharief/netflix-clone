"use client";

import { useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { inputClass } from "@/components/admin/fields";
import { buttonClass, dangerButtonClass } from ".";

/** For the actions that should not happen by reflex: the admin types the exact text first. */
export default function TypedConfirmDialog({ open, title, description, expectedText, confirmLabel, pending, onConfirm, onCancel, children }: {
  open: boolean; title: string; description: ReactNode; expectedText: string; confirmLabel: string; pending: boolean;
  onConfirm: () => void; onCancel: () => void; children?: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const matches = typed.trim() === expectedText;
  const close = () => {
    setTyped("");
    onCancel();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && close()}>
      <DialogContent showCloseButton={false} className="max-h-dvh overflow-y-auto bg-[#181818] text-white sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg">{title}</DialogTitle>
          <DialogDescription className="text-white/70">{description}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (matches && !pending) onConfirm();
          }}
          className="space-y-3"
        >
          {children}
          <label className="block text-sm text-white/70">
            Type <span className="select-all break-all font-mono text-white">{expectedText}</span> to confirm
            <input autoFocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} className={`${inputClass} mt-1`} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass} onClick={close} disabled={pending}>Cancel</button>
            <button type="submit" className={dangerButtonClass} disabled={!matches || pending}>{pending ? "Working…" : confirmLabel}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
