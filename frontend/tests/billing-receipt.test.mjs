import test from "node:test";
import assert from "node:assert/strict";
import { buildReceiptView, isValidPaymentId, loadReceipt, printReceipt, TEST_MODE_NOTICE } from "../lib/billing/receiptView.ts";

const R = { number: "NFX-2026-000123", issuedAt: "2026-12-01T10:30:00Z", status: "captured", customer: { name: "Aqheel", email: "a@example.test" }, plan: { code: "standard", name: "Standard" }, periodStart: "2026-12-01", periodEnd: "2027-01-01", amountPaise: 29900, currency: "INR", method: "upi", kind: "renewal", isTestMode: true };
const f = { money: (p) => `Rs${p / 100}`, date: (i) => `D(${i})`, dateTime: (i) => `DT(${i})` };
const ID = "a".repeat(24);

test("every block comes from the fixture", () => {
  const v = buildReceiptView(R, f);
  assert.equal(v.tabTitle, "NFX-2026-000123");
  assert.equal(v.number, "NFX-2026-000123");
  assert.equal(v.issueDate, "D(2026-12-01T10:30:00Z)");
  assert.deepEqual(v.billedTo, { name: "Aqheel", email: "a@example.test" });
  assert.deepEqual(v.item, { plan: "Standard", kind: "Renewal", period: "D(2026-12-01) to D(2027-01-01)" });
  assert.deepEqual(v.payment, { amount: "Rs299", method: "UPI", status: "Paid", paidAt: "DT(2026-12-01T10:30:00Z)" });
});

test("kind and method labels", () => {
  const k = (kind) => buildReceiptView({ ...R, kind }, f).item.kind;
  assert.deepEqual(["initial", "renewal", "upgrade_proration"].map(k), ["Subscription", "Renewal", "Plan upgrade"]);
  const m = (method) => buildReceiptView({ ...R, method }, f).payment.method;
  assert.deepEqual(["card", "upi", "netbanking", "wallet", null].map(m), ["Card", "UPI", "Netbanking", "Wallet", ""]);
});

test("Test Mode notice is always present, even if the API says isTestMode false", () => {
  assert.equal(buildReceiptView({ ...R, isTestMode: false }, f).testModeNotice, TEST_MODE_NOTICE);
  assert.equal(TEST_MODE_NOTICE, "Test Mode. No real money was charged. This is not a tax invoice.");
});

test("the view has no payment id, provider id or card digits, even if the API sent extras", () => {
  const dirty = { ...R, id: "pay_SECRET1", paymentId: "pay_SECRET2", providerPaymentId: "pay_SECRET3", razorpay_signature: "sig_X", last4: "4242" };
  const dump = JSON.stringify(buildReceiptView(dirty, f));
  for (const bad of ["SECRET", "sig_X", "4242", "pay_"]) assert.ok(!dump.includes(bad), bad);
});

test("malformed id: no API call, shown as not found", async () => {
  let calls = 0;
  const api = { getReceipt: async () => (calls++, R) };
  for (const id of ["", "abc", "g".repeat(24), ID + "0", "../etc/passwd", undefined, 42]) {
    assert.deepEqual(await loadReceipt(id, api), { state: "notfound" });
  }
  assert.equal(calls, 0);
  assert.equal(isValidPaymentId(ID), true);
  assert.equal(isValidPaymentId("A".repeat(24)), true);
});

test("404 is not found and carries no receipt data; other failures are errors; success returns the receipt", async () => {
  const fail = (status) => ({ getReceipt: async () => { throw Object.assign(new Error("x"), { response: { status, data: { message: "not yours" } } }); } });
  const nf = await loadReceipt(ID, fail(404));
  assert.deepEqual(nf, { state: "notfound" });
  assert.deepEqual(await loadReceipt(ID, fail(400)), { state: "notfound" });
  assert.deepEqual(await loadReceipt(ID, fail(500)), { state: "error" });
  assert.deepEqual(await loadReceipt(ID, { getReceipt: async () => { throw new Error("offline"); } }), { state: "error" });
  assert.deepEqual(await loadReceipt(ID, { getReceipt: async () => R }), { state: "ok", receipt: R });
});

test("print button calls window.print", () => {
  let n = 0;
  printReceipt({ print: () => n++ });
  assert.equal(n, 1);
});
