// Usage:  npm run check:billing-indexes
// Proves on a REAL MongoDB that the billing unique indexes reject duplicates (unit tests cannot do this).
// It works in a throw-away database called "netflix_billing_indexcheck" on the same server as MONGO_URI
// and drops that database at the end. Your real data is never touched.
import "dotenv/config";
import mongoose from "mongoose";
import Subscription from "../models/Subscription.js";
import Payment from "../models/Payment.js";
import WebhookEvent from "../models/WebhookEvent.js";
import StreamLease from "../models/StreamLease.js";
import Plan from "../models/Plan.js";

const oid = () => new mongoose.Types.ObjectId();
let failed = 0;

const expectDuplicate = async (label, fn) => {
  try {
    await fn();
    failed += 1;
    console.log(`FAIL  ${label}: the second insert was accepted`);
  } catch (error) {
    if (error?.code === 11000) console.log(`ok    ${label}`);
    else {
      failed += 1;
      console.log(`FAIL  ${label}: unexpected error ${error.message}`);
    }
  }
};
const expectOk = async (label, fn) => {
  try {
    await fn();
    console.log(`ok    ${label}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${label}: ${error.message}`);
  }
};

await mongoose.connect(process.env.MONGO_URI, { dbName: "netflix_billing_indexcheck" });
try {
  await Promise.all([Subscription, Payment, WebhookEvent, StreamLease, Plan].map((M) => M.syncIndexes()));

  const userId = oid();
  const sub = (over = {}) => ({
    userId, planCode: "basic", priceSnapshotPaise: 14900, status: "active", isLive: true, provider: "simulated", ...over,
  });

  const first = await Subscription.create(sub());
  await expectDuplicate("two LIVE subscriptions for one user", () => Subscription.create(sub({ status: "incomplete" })));
  await expectOk("a canceled (not live) subscription for the same user is allowed", () =>
    Subscription.create(sub({ status: "canceled", isLive: false })),
  );
  await expectOk("two subscriptions without a providerSubscriptionId are allowed (sparse)", () =>
    Subscription.create(sub({ userId: oid() })).then(() => Subscription.create(sub({ userId: oid() }))),
  );
  await Subscription.updateOne({ _id: first._id }, { $set: { providerSubscriptionId: "sim_sub_1" } });
  await expectDuplicate("same providerSubscriptionId twice", () =>
    Subscription.create(sub({ userId: oid(), providerSubscriptionId: "sim_sub_1" })),
  );

  const pay = (over = {}) => ({
    userId, subscriptionId: first._id, kind: "initial", planCode: "basic", amountPaise: 14900, provider: "simulated", ...over,
  });
  await Payment.create(pay({ providerPaymentId: "sim_pay_1", receiptNumber: "NFX-2026-000001" }));
  await expectDuplicate("same providerPaymentId twice", () => Payment.create(pay({ providerPaymentId: "sim_pay_1" })));
  await expectDuplicate("same receiptNumber twice", () => Payment.create(pay({ providerPaymentId: "sim_pay_2", receiptNumber: "NFX-2026-000001" })));
  await expectOk("payments without ids/receipts coexist (sparse)", () =>
    Payment.create(pay()).then(() => Payment.create(pay())),
  );

  await WebhookEvent.create({ eventId: "evt_1", provider: "simulated", type: "payment.captured" });
  await expectDuplicate("same webhook eventId twice", () =>
    WebhookEvent.create({ eventId: "evt_1", provider: "simulated", type: "payment.captured" }),
  );

  const lease = (over = {}) => ({
    userId, sessionId: "sid-A", profileId: oid(), contentType: "movie", contentId: oid(),
    lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 75000), ...over,
  });
  await StreamLease.create(lease());
  await expectDuplicate("two leases for one login session", () => StreamLease.create(lease()));
  await expectOk("a second login session gets its own lease", () => StreamLease.create(lease({ sessionId: "sid-B" })));

  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll billing index checks passed.");
} finally {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
process.exit(failed ? 1 : 0);
