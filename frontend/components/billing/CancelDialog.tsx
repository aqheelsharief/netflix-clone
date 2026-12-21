"use client";
import { useRef, useState } from "react";
import { useReturnFocus } from "@/hooks/useReturnFocus";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { billingApi } from "@/lib/api/billingApi";
import { describeBillingError } from "@/lib/billing/billingErrors";
import type { Subscription } from "@/lib/billing/types";

type Props = { copy: { title: string; body: string; keepLabel: string; confirmLabel: string }; onClose: () => void; onDone: (r: { subscription: Subscription }) => void };

/* "Keep subscription" comes first in the DOM and is autofocused: the safe button is the default. */
export default function CancelDialog({ copy, onClose, onDone }: Props) {
  useReturnFocus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const once = useRef(false);

  const confirm = async () => {
    if (once.current) return;
    once.current = true;
    setBusy(true);
    setError(null);
    try {
      onDone(await billingApi.cancel());
    } catch (e) {
      once.current = false;
      setBusy(false);
      setError(describeBillingError(e).message);
    }
  };

  return (
    <Dialog open onOpenChange={(next: boolean) => !next && !busy && onClose()}>
      <DialogContent showCloseButton={false} className="bg-[#181818] text-white sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg">{copy.title}</DialogTitle>
          <DialogDescription className="text-white/70">{copy.body}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <DialogFooter className="border-white/10 bg-transparent">
          <button type="button" autoFocus disabled={busy} onClick={onClose} className="min-h-11 rounded bg-white/20 px-4 py-2 text-sm font-semibold hover:bg-white/30 disabled:opacity-50">{copy.keepLabel}</button>
          <button type="button" disabled={busy} onClick={confirm} className="min-h-11 rounded bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">{busy ? "Working…" : copy.confirmLabel}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
