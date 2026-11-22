"use client";

import CenteredCard from "@/components/account/CenteredCard";
import { getApiError } from "@/lib/api/apiError";
import { authApi } from "@/lib/api/authApi";
import { XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const INVALID = "This link is invalid, has expired or has already been used.";

// Opened from the reset email. The emailed token is the credential.
export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null | undefined>(undefined); // undefined = not read yet
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [linkDead, setLinkDead] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token"));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (next.length < 8) return setError("Password must be at least 8 characters.");
    if (next.length > 72) return setError("Password must be at most 72 characters.");
    if (next !== confirm) return setError("Passwords don't match.");
    if (!token) return;

    setSaving(true);
    try {
      await authApi.resetPassword(token, next);
      router.replace("/login?reset=success");
    } catch (err) {
      const info = getApiError(err, "Could not reset your password");
      if (info.code === "LINK_INVALID") setLinkDead(true);
      else setError(info.message); // validation (the link is NOT used up) or lockout/rate-limit
      setSaving(false);
    }
  };

  if (token === undefined) return <CenteredCard><div className="h-40" /></CenteredCard>;

  if (!token || linkDead) {
    return (
      <CenteredCard>
        <div role="alert" className="flex flex-col items-center gap-4 text-center">
          <XCircle className="h-10 w-10 text-red-500" aria-hidden />
          <h1 className="text-2xl font-bold">Link not valid</h1>
          <p className="text-white/70">{INVALID}</p>
          <p className="text-sm text-white/50">
            Try signing in with your current password. If your account was secured, we&apos;ll email you a
            fresh reset link.
          </p>
          <Link href="/login" className="mt-2 rounded bg-white/10 px-6 py-2.5 font-medium hover:bg-white/20">
            Go to sign in
          </Link>
        </div>
      </CenteredCard>
    );
  }

  const inputClass =
    "w-full rounded bg-[#333333] px-4 py-3 text-base text-white placeholder-white/40 focus:outline-none focus:ring-1 focus:ring-white";

  return (
    <CenteredCard>
      <h1 className="mb-2 text-3xl font-bold">Set a new password</h1>
      <p className="mb-6 text-white/60">Choose a password you don&apos;t use anywhere else.</p>

      {error && (
        <div role="alert" className="mb-4 rounded bg-[#e87c03] px-4 py-3 text-sm">
          {error}
        </div>
      )}

      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="new" className="mb-1 block text-sm text-white/80">New password (8+ characters)</label>
          <input id="new" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" className={inputClass} />
        </div>
        <div>
          <label htmlFor="confirm" className="mb-1 block text-sm text-white/80">Confirm new password</label>
          <input id="confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" className={inputClass} />
        </div>
        <button type="submit" disabled={saving} className="w-full rounded bg-red-600 py-3 font-medium hover:bg-red-700 disabled:opacity-60">
          {saving ? "Saving…" : "Update password"}
        </button>
      </form>
    </CenteredCard>
  );
}
