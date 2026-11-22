"use client";

import AccountShell from "@/components/account/AccountShell";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useToast } from "@/components/ui/Toast";
import { useAuth } from "@/context/Authcontext";
import { getApiError } from "@/lib/api/apiError";
import { authApi } from "@/lib/api/authApi";
import { securityApi } from "@/lib/api/securityApi";
import type { SecuritySettings } from "@/lib/types";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

const PRESETS = [
  { value: 20, label: "Sensitive (20)", hint: "Alert on small changes, like a new device." },
  { value: 40, label: "Normal (40)", hint: "Alert on a new device or a new country. Recommended." },
  { value: 70, label: "Strict (70)", hint: "Alert only when several signals combine, like a new device in a new country." },
];

const TOGGLES: { key: "alertOnNewDevice" | "alertOnUnusualLocation" | "alertOnFailures"; title: string; hint: string }[] = [
  { key: "alertOnNewDevice", title: "New device", hint: "A sign-in from a browser or device we haven't seen before." },
  { key: "alertOnUnusualLocation", title: "Unusual location", hint: "A sign-in from a new country or network. VPNs and travel can trigger this." },
  { key: "alertOnFailures", title: "Repeated failed attempts", hint: "Several wrong passwords before a successful sign-in, or a lockout." },
];

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-red-600" : "bg-white/25"}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform ${checked ? "translate-x-5" : ""}`}
      />
    </button>
  );
}

const inputClass =
  "w-full rounded bg-[#333333] px-4 py-3 text-base text-white placeholder-white/40 focus:outline-none focus:ring-1 focus:ring-white";

function AlertSettingsCard() {
  const toast = useToast();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<SecuritySettings | null>(null);
  const [draft, setDraft] = useState<SecuritySettings | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const settings = await securityApi.getSettings();
      setSaved(settings);
      setDraft(settings);
      setStatus("ready");
    } catch (e) {
      setError(getApiError(e, "Could not load your alert settings").message);
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (status === "loading") return <Skeleton className="h-72 w-full" />;
  if (status === "error" || !draft || !saved) return <ErrorState message={error} onRetry={load} />;

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const isPreset = PRESETS.some((p) => p.value === draft.threshold);
  const presetHint = PRESETS.find((p) => p.value === draft.threshold)?.hint;

  const save = async () => {
    setSaving(true);
    try {
      const next = await securityApi.saveSettings(draft);
      setSaved(next);
      setDraft(next);
      toast.success("Alert settings saved");
    } catch (e) {
      toast.error(getApiError(e, "Could not save your settings").message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="alerts" className="rounded-lg bg-white/5 p-5 ring-1 ring-white/10">
      <h2 id="alerts" className="text-xl font-semibold">Sign-in alerts</h2>
      <p className="mt-1 mb-5 text-sm text-white/60">
        We email you when a sign-in looks unusual. We never block a sign-in because of this, since VPNs,
        shared networks and changing IP addresses are normal.
      </p>

      <ul className="divide-y divide-white/10">
        {TOGGLES.map(({ key, title, hint }) => (
          <li key={key} className="flex items-center gap-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{title}</p>
              <p className="text-sm text-white/60">{hint}</p>
            </div>
            <Toggle checked={draft[key]} label={title} onChange={(v) => setDraft({ ...draft, [key]: v })} />
          </li>
        ))}
      </ul>

      <div className="mt-5">
        <label htmlFor="threshold" className="mb-2 block font-medium">Alert sensitivity</label>
        <select
          id="threshold"
          value={draft.threshold}
          onChange={(e) => setDraft({ ...draft, threshold: Number(e.target.value) })}
          className={inputClass}
        >
          {PRESETS.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
          {!isPreset && <option value={draft.threshold}>Custom ({draft.threshold})</option>}
        </select>
        {presetHint && <p className="mt-2 text-sm text-white/60">{presetHint}</p>}
      </div>

      <button
        type="button"
        onClick={save}
        disabled={!dirty || saving}
        className="mt-6 rounded bg-red-600 px-5 py-2.5 font-medium hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save changes"}
      </button>
    </section>
  );
}

function ChangePasswordCard() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!current) found.currentPassword = "Enter your current password";
    if (next.length < 8) found.newPassword = "New password must be at least 8 characters";
    else if (next === current) found.newPassword = "New password must be different from the current one";
    if (confirm !== next) found.confirm = "Passwords don't match";
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      await authApi.changePassword(current, next);
      toast.success("Password changed. Your other devices were signed out.");
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (err) {
      const info = getApiError(err, "Could not change your password");
      if (info.code === "INVALID_CREDENTIALS") setErrors({ currentPassword: info.message });
      else if (info.fields) setErrors(info.fields);
      else toast.error(info.message); // includes TOO_MANY_ATTEMPTS with the wait time
    } finally {
      setSaving(false);
    }
  };

  const field = (id: string, label: string, value: string, set: (v: string) => void, errKey: string, auto: string) => (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm text-white/80">{label}</label>
      <input
        id={id}
        type="password"
        value={value}
        onChange={(e) => set(e.target.value)}
        autoComplete={auto}
        aria-invalid={!!errors[errKey]}
        className={inputClass}
      />
      {errors[errKey] && <p role="alert" className="mt-1 text-sm text-red-400">{errors[errKey]}</p>}
    </div>
  );

  return (
    <section aria-labelledby="password" className="rounded-lg bg-white/5 p-5 ring-1 ring-white/10">
      <h2 id="password" className="text-xl font-semibold">Change password</h2>
      <p className="mt-1 mb-5 text-sm text-white/60">
        Changing your password signs you out of every other device. This one stays signed in.
      </p>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {field("current", "Current password", current, setCurrent, "currentPassword", "current-password")}
        {field("new", "New password (8+ characters)", next, setNext, "newPassword", "new-password")}
        {field("confirm", "Confirm new password", confirm, setConfirm, "confirm", "new-password")}
        <button
          type="submit"
          disabled={saving}
          className="rounded bg-red-600 px-5 py-2.5 font-medium hover:bg-red-700 disabled:opacity-60"
        >
          {saving ? "Changing…" : "Change password"}
        </button>
      </form>
    </section>
  );
}

function SignOutEverywhereCard() {
  const router = useRouter();
  const toast = useToast();
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      await authApi.logoutAll(true);
      await logout(); // clears local state; its own server call is expected to be rejected now
      router.replace("/login");
    } catch (e) {
      toast.error(getApiError(e, "Could not sign you out everywhere").message);
      setBusy(false);
      setOpen(false);
    }
  };

  return (
    <section aria-labelledby="everywhere" className="rounded-lg bg-white/5 p-5 ring-1 ring-white/10">
      <h2 id="everywhere" className="text-xl font-semibold">Sign out everywhere</h2>
      <p className="mt-1 mb-5 text-sm text-white/60">
        Ends every session on every device, including this one. Use it if you lost a device or think
        someone else has access.
      </p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded border border-red-500/60 px-5 py-2.5 font-medium text-red-400 hover:bg-red-500/10"
      >
        Sign out of all devices
      </button>
      <ConfirmDialog
        open={open}
        title="Sign out of all devices?"
        description="Every device, including this one, will be signed out and you'll need to sign in again."
        confirmLabel="Sign out everywhere"
        destructive
        loading={busy}
        onConfirm={run}
        onCancel={() => setOpen(false)}
      />
    </section>
  );
}

export default function SecurityPage() {
  return (
    <AccountShell title="Security settings" subtitle="Control sign-in alerts and keep your account safe.">
      <div className="space-y-6">
        <AlertSettingsCard />
        <ChangePasswordCard />
        <SignOutEverywhereCard />
      </div>
    </AccountShell>
  );
}
