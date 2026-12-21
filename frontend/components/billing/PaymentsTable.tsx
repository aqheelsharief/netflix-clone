"use client";
import Link from "next/link";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { formatDate } from "@/lib/billing/dates";
import { describePayment, hasReceipt, paymentChip, receiptHref } from "@/lib/billing/dashboardState";
import { formatINR } from "@/lib/billing/money";
import type { Payment } from "@/lib/billing/types";

const CHIP = {
  good: "bg-green-500/15 text-green-300 ring-green-400/30",
  bad: "bg-red-500/15 text-red-300 ring-red-400/30",
  neutral: "bg-white/10 text-white/80 ring-white/20",
} as const;

type Props = {
  items: Payment[];
  loading: boolean;
  loadingMore: boolean;
  error: boolean;
  hasMore: boolean;
  planNames: Record<string, string>;
  onRetry: () => void;
  onLoadMore: () => void;
};

function StatusChip({ payment }: { payment: Payment }) {
  const c = paymentChip(payment);
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${CHIP[c.tone]}`}>{c.label}</span>;
}
const Receipt = ({ payment }: { payment: Payment }) =>
  hasReceipt(payment) ? (
    <Link href={receiptHref(payment.id)} className="text-sm font-medium text-white underline underline-offset-2 hover:text-red-400">Receipt</Link>
  ) : null;

export default function PaymentsTable({ items, loading, loadingMore, error, hasMore, planNames, onRetry, onLoadMore }: Props) {
  const when = (p: Payment) => formatDate(p.capturedAt ?? p.periodStart);
  return (
    <section aria-labelledby="payments-h" className="mt-8">
      <h2 id="payments-h" className="mb-3 text-xl font-semibold">Payment history</h2>
      {loading && items.length === 0 ? (
        <div aria-busy="true" aria-label="Loading payments" className="space-y-2">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
        </div>
      ) : error && items.length === 0 ? (
        <ErrorState message="We could not load your payments." onRetry={onRetry} />
      ) : items.length === 0 ? (
        <EmptyState title="No payments yet" />
      ) : (
        <>
          {/* 640 px and up: a table. Below: stacked cards, never a sideways scroll. */}
          <table className="hidden w-full text-left text-sm sm:table">
            <caption className="sr-only">Payment history: date, description, amount and status. Paid rows have a receipt link.</caption>
            <thead className="text-white/60">
              <tr><th className="py-2 pr-3 font-medium">Date</th><th className="py-2 pr-3 font-medium">Description</th><th className="py-2 pr-3 font-medium">Amount</th><th className="py-2 pr-3 font-medium">Status</th><th className="py-2 font-medium"><span className="sr-only">Receipt</span></th></tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="border-t border-white/10">
                  <td className="py-3 pr-3">{when(p)}</td>
                  <td className="py-3 pr-3">{describePayment(p, planNames[p.planCode])}</td>
                  <td className="py-3 pr-3">{formatINR(p.amountPaise)}</td>
                  <td className="py-3 pr-3"><StatusChip payment={p} /></td>
                  <td className="py-3 text-right"><Receipt payment={p} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="space-y-3 sm:hidden">
            {items.map((p) => (
              <li key={p.id} className="rounded-lg bg-white/5 p-4 ring-1 ring-white/10">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-medium">{describePayment(p, planNames[p.planCode])}</p>
                  <StatusChip payment={p} />
                </div>
                <p className="mt-1 text-sm text-white/60">{when(p)}</p>
                <div className="mt-2 flex items-center justify-between">
                  <p className="font-semibold">{formatINR(p.amountPaise)}</p>
                  <Receipt payment={p} />
                </div>
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="mt-3 text-sm text-red-300">Could not load more. <button type="button" onClick={onLoadMore} className="underline">Try again</button></p>}
          {hasMore && (
            <button type="button" disabled={loadingMore} onClick={onLoadMore} className="mt-4 min-h-11 rounded bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/20 disabled:opacity-60">
              {loadingMore ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </section>
  );
}
