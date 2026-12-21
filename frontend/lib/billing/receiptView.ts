import type { Receipt } from "./types";

/*
| The receipt page's logic as pure functions (doc 5, section 5). No React, no runtime imports:
| dates and money are formatted by the caller. The view model holds only fields that may be printed:
| no payment id, no provider id, no card digits, nothing the API did not send.
*/
const OBJECT_ID = /^[a-f0-9]{24}$/i;
/** A malformed id is treated like a 404 without calling the API. */
export const isValidPaymentId = (id: unknown): id is string => typeof id === "string" && OBJECT_ID.test(id);

const KIND: Record<string, string> = { initial: "Subscription", renewal: "Renewal", upgrade_proration: "Plan upgrade" };
const METHOD: Record<string, string> = { card: "Card", upi: "UPI", netbanking: "Netbanking", wallet: "Wallet" };

export const TEST_MODE_NOTICE = "Test Mode. No real money was charged. This is not a tax invoice.";
export const NOT_FOUND_TEXT = "We couldn't find that receipt";

export type ReceiptView = {
  tabTitle: string;
  number: string;
  issueDate: string;
  testModeNotice: string;
  billedTo: { name: string; email: string };
  item: { plan: string; kind: string; period: string };
  payment: { amount: string; method: string; status: string; paidAt: string };
};

export function buildReceiptView(r: Receipt, f: { money: (paise: number) => string; date: (iso: string | null) => string; dateTime: (iso: string | null) => string }): ReceiptView {
  const number = r.number ?? "Receipt";
  return {
    tabTitle: number,
    number,
    issueDate: f.date(r.issuedAt),
    testModeNotice: TEST_MODE_NOTICE, // always, whatever the API says
    billedTo: { name: r.customer?.name ?? "", email: r.customer?.email ?? "" },
    item: {
      plan: r.plan?.name ?? "",
      kind: KIND[r.kind] ?? "Payment",
      period: r.periodStart && r.periodEnd ? `${f.date(r.periodStart)} to ${f.date(r.periodEnd)}` : "",
    },
    payment: {
      amount: f.money(r.amountPaise),
      method: r.method ? (METHOD[r.method] ?? "") : "",
      status: r.status === "captured" ? "Paid" : r.status === "refunded" ? "Refunded" : "",
      paidAt: f.dateTime(r.issuedAt),
    },
  };
}

export type ReceiptLoad = { state: "ok"; receipt: Receipt } | { state: "notfound" } | { state: "error" };

/* 404 and a bad id look the same on purpose: the page never says whether it was not yours, missing, or unpaid. */
export async function loadReceipt(id: unknown, api: { getReceipt: (id: string) => Promise<Receipt> }): Promise<ReceiptLoad> {
  if (!isValidPaymentId(id)) return { state: "notfound" };
  try {
    return { state: "ok", receipt: await api.getReceipt(id) };
  } catch (e) {
    const status = (e as { response?: { status?: number } })?.response?.status;
    return status === 404 || status === 400 ? { state: "notfound" } : { state: "error" };
  }
}

export const printReceipt = (win: { print: () => void }) => win.print();
