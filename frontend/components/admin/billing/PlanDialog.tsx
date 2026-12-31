"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SelectField, TextAreaField, TextField } from "@/components/admin/fields";
import { buttonClass, dangerButtonClass } from "@/components/admin/ui";
import { useAdminAction } from "@/hooks/useAdminAction";
import { adminApi } from "@/lib/api/adminApi";
import { planValues, readPlanForm, type PlanValues } from "@/lib/admin/planForm";
import type { AdminPlan } from "@/types/admin";

/** Mounted only while open, so every opening starts from the saved plan. */
export default function PlanDialog({ plan, onClose, onSaved }: { plan: AdminPlan; onClose: () => void; onSaved: () => void }) {
  const [values, setValues] = useState(() => planValues(plan));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const action = useAdminAction();
  const server = action.error?.fields ?? {};

  const bind = (key: keyof PlanValues) => ({
    id: `plan-${key}`,
    value: values[key],
    error: errors[key] || server[key === "price" ? "pricePaise" : key],
    onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value })),
  });

  const save = () => {
    const { errors: found, patch } = readPlanForm(values, plan);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (!Object.keys(patch).length) return onClose();
    action.run(() => adminApi.updatePlan(plan.code, patch), () => onSaved());
  };

  // On failure useAdminAction still calls done only on success, so the dialog stays open with the reason.
  return (
    <Dialog open onOpenChange={(open) => !open && !action.pending && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-dvh overflow-y-auto bg-[#181818] text-white sm:max-w-md">
        <DialogHeader><DialogTitle className="text-lg">Edit {plan.name}</DialogTitle></DialogHeader>
        <p className="text-sm text-white/60">A new price applies to new subscriptions only. Current subscribers keep theirs.</p>
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <TextField label="Name" {...bind("name")} />
          <TextField label="Price per month (₹)" {...bind("price")} inputMode="decimal" />
          <TextField label="Screens at once" {...bind("maxStreams")} inputMode="numeric" />
          <SelectField label="Best quality" {...bind("maxQuality")}>
            {[480, 720, 1080].map((q) => <option key={q} value={q}>{q}p</option>)}
          </SelectField>
          <TextAreaField label="Features (one per line)" {...bind("features")} />
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass} disabled={action.pending} onClick={onClose}>Cancel</button>
            <button type="submit" className={dangerButtonClass} disabled={action.pending}>{action.pending ? "Saving…" : "Save plan"}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
