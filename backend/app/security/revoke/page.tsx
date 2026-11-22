"use client";

import CenteredCard from "@/components/account/CenteredCard";
import { getApiError } from "@/lib/api/apiError";
import { securityApi } from "@/lib/api/securityApi";
import { clearAuthStorage } from "@/lib/axios";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

type State =
  | { kind: "working" }
  | { kind: "done"; message: string }
  | { kind: "invalid"; message: string };

const INVALID = "This link is invalid or has already been used.";

// Opened from the "This wasn't me" button in the alert email.
// The link only OPENS this page; the page POSTs. A GET that changed state would be
// triggered by mail scanners and link previews, burning the single-use token.
export default function RevokePage() {
  const [state, setState] = useState<State>({ kind: "working" });
  // React Strict Mode runs effects twice in development: the token is single-use, so only
  // the first run may send it.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setState({ kind: "invalid", message: INVALID });
      return;
    }

    securityApi
      .consumeRevokeLink(token)
      .then((res) => {
        // Every session of this account is gone, including any in this browser.
        clearAuthStorage();
        setState({ kind: "done", message: res.data?.message || "Your account has been secured. Check your email to set a new password." });
      })
      .catch((e) => {
        const info = getApiError(e, INVALID);
        setState({ kind: "invalid", message: info.code === "LINK_INVALID" ? INVALID : info.message });
      });
  }, []);

  return (
    <CenteredCard>
      {state.kind === "working" && (
        <div role="status" className="flex flex-col items-center gap-4 text-center">
          <Loader2 className="h-10 w-10 animate-spin text-red-600" aria-hidden />
          <h1 className="text-2xl font-bold">Securing your account…</h1>
          <p className="text-white/60">This only takes a moment.</p>
        </div>
      )}

      {state.kind === "done" && (
        <div role="status" className="flex flex-col items-center gap-4 text-center">
          <CheckCircle2 className="h-10 w-10 text-green-500" aria-hidden />
          <h1 className="text-2xl font-bold">Account secured</h1>
          <p className="text-white/70">{state.message}</p>
          <p className="text-sm text-white/50">
            All devices were signed out. The reset link in that email works once and expires in 30 minutes.
          </p>
          <Link href="/login" className="mt-2 rounded bg-red-600 px-6 py-2.5 font-medium hover:bg-red-700">
            Go to sign in
          </Link>
        </div>
      )}

      {state.kind === "invalid" && (
        <div role="alert" className="flex flex-col items-center gap-4 text-center">
          <XCircle className="h-10 w-10 text-red-500" aria-hidden />
          <h1 className="text-2xl font-bold">Link not valid</h1>
          <p className="text-white/70">{state.message}</p>
          <p className="text-sm text-white/50">
            If you still think someone else has access, sign in and use{" "}
            <strong className="text-white/70">Account → Security → Sign out of all devices</strong>, then change your password.
          </p>
          <Link href="/login" className="mt-2 rounded bg-white/10 px-6 py-2.5 font-medium hover:bg-white/20">
            Go to sign in
          </Link>
        </div>
      )}
    </CenteredCard>
  );
}
