"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import Navbar from "@/components/Navbar";
import RequireAuth from "@/components/RequireAuth";
import TestModeBadge from "@/components/billing/TestModeBadge";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import { billingApi } from "@/lib/api/billingApi";
import { formatDate, formatDateTime } from "@/lib/billing/dates";
import { formatINR } from "@/lib/billing/money";
import { buildReceiptView, loadReceipt, NOT_FOUND_TEXT, printReceipt, type ReceiptLoad } from "@/lib/billing/receiptView";

const fmt = { money: formatINR, date: (i: string | null) => formatDate(i), dateTime: (i: string | null) => formatDateTime(i) };

function ReceiptBody() {
  const params = useParams<{ paymentId: string }>();
  const id = params?.paymentId;
  const [result, setResult] = useState<ReceiptLoad | null>(null);

  const load = useCallback(() => {
    setResult(null);
    void loadReceipt(id, billingApi).then(setResult);
  }, [id]);
  useEffect(load, [load]);

  const view = result?.state === "ok" ? buildReceiptView(result.receipt, fmt) : null;
  useEffect(() => {
    if (view) document.title = view.tabTitle; // the saved PDF's default file name
  }, [view]);

  const row = "flex justify-between gap-4 py-1.5 text-sm";
  return (
    <main className="mx-auto w-full max-w-2xl px-4 pt-24 pb-16 print:max-w-none print:p-0 sm:px-6">
      {result === null && <div aria-busy="true" aria-label="Loading receipt" className="space-y-3"><Skeleton className="h-8 w-48" /><Skeleton className="h-64 w-full" /></div>}

      {result?.state === "notfound" && (
        <div className="py-16 text-center">
          <h1 className="text-xl font-semibold">{NOT_FOUND_TEXT}</h1>
          <Link href="/account/billing" className="mt-4 inline-block rounded bg-white/15 px-4 py-2 text-sm font-semibold hover:bg-white/25">Back to billing</Link>
        </div>
      )}
      {result?.state === "error" && <ErrorState message="We could not load this receipt." onRetry={load} />}

      {view && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
            <button type="button" onClick={() => printReceipt(window)} className="min-h-11 rounded bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">Print or save as PDF</button>
            <Link href="/account/billing" className="text-sm text-white/70 underline underline-offset-2 hover:text-white">Back to billing</Link>
          </div>

          <article aria-label="Receipt" className="rounded-lg bg-white p-6 text-neutral-900 shadow-lg print:break-inside-avoid print:rounded-none print:p-0 print:shadow-none sm:p-8">
            <header className="flex flex-col gap-2 border-b border-neutral-300 pb-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-xl font-bold tracking-tight">Netflix Clone</p>
                <h1 className="text-lg font-semibold">Receipt</h1>
              </div>
              <div className="text-sm sm:text-right">
                <p className="font-semibold">{view.number}</p>
                <p className="text-neutral-600">Issued {view.issueDate}</p>
              </div>
            </header>

            <p className="mt-4 flex items-start gap-2 rounded border-2 border-neutral-900 px-3 py-2 text-sm font-semibold">
              <span className="print:hidden"><TestModeBadge /></span>
              <span>{view.testModeNotice}</span>
            </p>

            <section className="mt-5" aria-label="Billed to">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Billed to</h2>
              <p className="mt-1 text-sm font-medium">{view.billedTo.name}</p>
              <p className="text-sm text-neutral-600">{view.billedTo.email}</p>
            </section>

            <section className="mt-5" aria-label="Item">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Item</h2>
              <div className={row}><span>Plan</span><span className="font-medium">{view.item.plan}</span></div>
              <div className={row}><span>Type</span><span className="font-medium">{view.item.kind}</span></div>
              {view.item.period && <div className={row}><span>Billing period</span><span className="text-right font-medium">{view.item.period}</span></div>}
            </section>

            <section className="mt-5 border-t border-neutral-300 pt-4" aria-label="Payment">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Payment</h2>
              <div className={row}><span>Amount</span><span className="text-base font-bold">{view.payment.amount}</span></div>
              {view.payment.method && <div className={row}><span>Method</span><span className="font-medium">{view.payment.method}</span></div>}
              {view.payment.status && <div className={row}><span>Status</span><span className="font-medium">{view.payment.status}</span></div>}
              <div className={row}><span>Paid on</span><span className="font-medium">{view.payment.paidAt}</span></div>
            </section>
          </article>
        </>
      )}
    </main>
  );
}

export default function ReceiptPage() {
  return (
    <RequireAuth>
      <div className="min-h-screen bg-[#141414] text-white print:min-h-0 print:bg-white print:text-black">
        <div className="print:hidden">
          <Suspense fallback={<div className="h-16" />}>
            <Navbar />
          </Suspense>
        </div>
        <ReceiptBody />
      </div>
    </RequireAuth>
  );
}
