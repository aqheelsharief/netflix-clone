import test from "node:test";
import assert from "node:assert/strict";
import { buildBillingHarness } from "./helpers/billingFakes.js";

// Real billing service (fake stores): one user can never see or open another user's payments.
const activate = async (h, userId, planCode = "standard") => {
  const { checkout } = await h.billing.subscribe({ userId, planCode });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  await h.billing.verifyCheckout({ userId, kind: "subscription", fields: r.checkoutFields });
};

test("listMyPayments shows only my rows; receipts of someone else's payment are 404", async () => {
  const h = await buildBillingHarness();
  await activate(h, "u1");
  await activate(h, "u2", "basic");
  const mine = await h.billing.listMyPayments({ userId: "u1", page: 1, limit: 10 });
  const theirs = await h.billing.listMyPayments({ userId: "u2", page: 1, limit: 10 });
  assert.equal(mine.total, 1);
  assert.equal(theirs.total, 1);
  assert.equal(mine.items[0].planCode, "standard");
  assert.equal(theirs.items[0].planCode, "basic");
  const theirId = String(theirs.items[0].id ?? theirs.items[0]._id);
  await assert.rejects(h.billing.getReceipt({ userId: "u1", paymentId: theirId }), (e) => e.status === 404);
  const own = await h.billing.getReceipt({ userId: "u1", paymentId: String(mine.items[0].id ?? mine.items[0]._id) });
  assert.equal(own.payment.status, "captured");
});

test("receipt of a non-captured payment is 404", async () => {
  const h = await buildBillingHarness();
  await activate(h, "u1");
  const [p] = [...h.payments.rows.values()];
  h.payments.rows.set(String(p._id), { ...p, status: "failed" });
  await assert.rejects(h.billing.getReceipt({ userId: "u1", paymentId: String(p._id) }), (e) => e.status === 404);
});
