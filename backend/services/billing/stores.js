/*
| Mongo adapters for the stores the billing services take as injected dependencies (the services never import
| Mongoose themselves, so tests run on the in-memory fakes in tests/helpers/billingFakes.js).
| Everything returns plain objects (.lean()). Duplicate-key errors (code 11000) are passed through on purpose:
| the callers rely on them (unique indexes are the concurrency control, there are no transactions).
*/
import mongoose from "mongoose";
import Subscription from "../../models/Subscription.js";
import Payment from "../../models/Payment.js";
import WebhookEvent from "../../models/WebhookEvent.js";
import Counter from "../../models/Counter.js";
import Plan from "../../models/Plan.js";
import User from "../../models/User.js";
import StreamLease from "../../models/StreamLease.js";

// A malformed id means "not found", never a CastError (500).
const validId = (id) => mongoose.isValidObjectId(id);

export const mongoSubscriptionStore = (model = Subscription) => ({
  insert: async (doc) => (await model.create(doc)).toObject(),
  findById: async (id) => (validId(id) ? ((await model.findById(id).lean()) ?? null) : null),
  findByProviderId: async (providerSubscriptionId) => (await model.findOne({ providerSubscriptionId }).lean()) ?? null,
  findLiveByUser: async (userId) => (await model.findOne({ userId, isLive: true }).lean()) ?? null,
  findLatestByUser: async (userId) => (await model.findOne({ userId }).sort({ createdAt: -1 }).lean()) ?? null,
  // Time-based sweeps: unpaid starts older than 24 h, and live subscriptions whose period has ended.
  listSweepCandidates: async ({ now, limit = 500 }) =>
    model
      .find({
        $or: [
          { status: "incomplete", createdAt: { $lte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } },
          { status: { $in: ["active", "past_due"] }, currentPeriodEnd: { $lte: now } },
        ],
      })
      .limit(limit)
      .lean(),
  listRenewing: async ({ from, to, limit = 1000 }) =>
    model.find({ status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: { $gt: from, $lte: to } }).limit(limit).lean(),
  // Reconciliation: live ones, recent unpaid starts, recently ended. Never-reconciled first (null sorts first).
  listReconcilable: async ({ now, limit }) =>
    model
      .find({
        $or: [
          { status: { $in: ["active", "past_due"] } },
          { status: "incomplete", createdAt: { $gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
          { status: { $in: ["canceled", "expired"] }, endedAt: { $gte: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000) } },
        ],
      })
      .sort({ lastReconciledAt: 1 })
      .limit(limit)
      .lean(),
  // Not versioned and not a "real" change: it must never make a concurrent webhook write conflict.
  touchReconciled: async (id, at) => {
    await model.updateOne({ _id: id }, { $set: { lastReconciledAt: at } }, { timestamps: false });
  },
  // Compare-and-set: true only if nobody wrote since we read `version`.
  updateIfVersion: async (id, version, patch) => {
    const result = await model.updateOne({ _id: id, version }, { $set: patch, $inc: { version: 1 } });
    return result.matchedCount === 1;
  },
});

export const mongoPaymentStore = (model = Payment) => ({
  insert: async (doc) => (await model.create(doc)).toObject(),
  findById: async (id) => (validId(id) ? ((await model.findById(id).lean()) ?? null) : null),
  findByProviderPaymentId: async (providerPaymentId) => (await model.findOne({ providerPaymentId }).lean()) ?? null,
  findByProviderOrderId: async (providerOrderId) =>
    (await model.findOne({ providerOrderId }).sort({ createdAt: -1 }).lean()) ?? null,
  update: async (id, patch) => {
    await model.updateOne({ _id: id }, { $set: patch });
  },
  listBySubscription: async (subscriptionId) => model.find({ subscriptionId }).lean(),
  listByUser: async ({ userId, skip, limit }) => {
    const [items, total] = await Promise.all([
      model.find({ userId }).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
      model.countDocuments({ userId }),
    ]);
    return { items, total };
  },
  // Open (never paid) upgrade orders of a subscription become failed/superseded when a newer one is created.
  supersedeOpenUpgrades: async (subscriptionId) => {
    await model.updateMany(
      { subscriptionId, kind: "upgrade_proration", status: "created" },
      { $set: { status: "failed", failureCode: "superseded", failureReason: "A newer upgrade was started" } },
    );
  },
  // Only writes while the payment has no receipt number yet: a retry can never assign a second one.
  setReceiptIfNone: async (id, receiptNumber) => {
    const result = await model.updateOne(
      { _id: id, $or: [{ receiptNumber: { $exists: false } }, { receiptNumber: null }] },
      { $set: { receiptNumber } },
    );
    return result.modifiedCount === 1;
  },
});

export const mongoCounterStore = (model = Counter) => ({
  next: async (key) => {
    const row = await model.findOneAndUpdate({ _id: key }, { $inc: { seq: 1 } }, { upsert: true, new: true }).lean();
    return row.seq;
  },
});

export const mongoPlanLookup = (model = Plan) => ({
  findByCode: async (code) => (await model.findOne({ code }).lean()) ?? null,
  listAll: async () => model.find({}).lean(),
  findByProviderPlanId: async (razorpayPlanId) => (await model.findOne({ razorpayPlanId }).lean()) ?? null,
});

export const mongoUserLookup = (model = User) => ({
  findById: async (id) => (await model.findById(id).select("name email").lean()) ?? null,
});

export const mongoLeaseStore = (model = StreamLease) => ({
  deleteByUserId: async (userId) => {
    await model.deleteMany({ userId });
  },
});

export const mongoWebhookEventStore = (model = WebhookEvent) => ({
  insert: async (doc) => (await model.create(doc)).toObject(),
  findByEventId: async (eventId) => (await model.findOne({ eventId }).lean()) ?? null,
  update: async (eventId, patch) => {
    await model.updateOne({ eventId }, { $set: patch });
  },
  // Conditional takeover: only succeeds if the row is still exactly in the state we observed.
  claim: async (eventId, observed, patch) =>
    (await model
      .findOneAndUpdate(
        { eventId, status: observed.status, attempts: observed.attempts, lockedUntil: observed.lockedUntil ?? null },
        { $set: patch, $inc: { attempts: 1 } },
        { new: true },
      )
      .lean()) ?? null,
  listRetryable: async ({ now, maxAttempts, limit }) =>
    model
      .find({
        attempts: { $lt: maxAttempts },
        $or: [{ status: "failed" }, { status: "processing", lockedUntil: { $lt: now } }],
      })
      .sort({ receivedAt: 1 })
      .limit(limit)
      .lean(),
});

// ---- stream leases (Task 4, stage 7) ----
export const mongoStreamLeaseStore = (model = StreamLease) => ({
  // Upsert: a session plays one thing at a time, so new content replaces the old row. createdAt is kept
  // (it is the session's rank when slots are counted). A concurrent first insert for the same session
  // can lose the unique index race once: retry as a plain update.
  upsert: async ({ userId, sessionId, profileId, contentType, contentId, quality, lastSeenAt, expiresAt }) => {
    const run = () =>
      model
        .findOneAndUpdate(
          { userId, sessionId },
          { $set: { profileId, contentType, contentId, quality, lastSeenAt, expiresAt } },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        )
        .lean();
    try {
      return await run();
    } catch (error) {
      if (error?.code === 11000) return run();
      throw error;
    }
  },
  listUnexpired: async (userId, now) => model.find({ userId, expiresAt: { $gt: now } }).lean(),
  findOne: async (userId, sessionId) => (await model.findOne({ userId, sessionId }).lean()) ?? null,
  renew: async (userId, sessionId, { lastSeenAt, expiresAt, now }) =>
    (await model
      .findOneAndUpdate({ userId, sessionId, expiresAt: { $gt: now } }, { $set: { lastSeenAt, expiresAt } }, { new: true })
      .lean()) ?? null,
  deleteOne: async (userId, sessionId) => {
    await model.deleteOne({ userId, sessionId });
  },
  deleteMany: async (userId) => {
    await model.deleteMany({ userId });
  },
  deleteSessions: async (userId, sessionIds) => {
    await model.deleteMany({ userId, sessionId: { $in: sessionIds } });
  },
});
