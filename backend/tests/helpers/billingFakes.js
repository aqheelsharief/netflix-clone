// Shared fakes for the billing tests. Grows with each stage (stores, clock, provider, ...).
// Stores must behave like the real indexes: a fake that accepts duplicates makes concurrency tests meaningless.

// In-memory Plan store with the unique `code` index and rank ordering of the real one.
export const fakePlanStore = (initial = []) => {
  const rows = new Map(initial.map((p) => [p.code, { ...p }]));
  return {
    rows,
    list: async ({ activeOnly } = {}) =>
      [...rows.values()].filter((p) => !activeOnly || p.active).sort((a, b) => a.rank - b.rank).map((p) => ({ ...p })),
    findByCode: async (code) => (rows.has(code) ? { ...rows.get(code) } : null),
    upsertByCode: async (code, fields) => {
      rows.set(code, { ...(rows.get(code) ?? {}), ...fields, code });
      return { ...rows.get(code) };
    },
    setActive: async (code, active) => {
      if (!rows.has(code)) return null;
      rows.get(code).active = active;
      return { ...rows.get(code) };
    },
  };
};

// Minimal stand-in for the Mongoose Plan model used by scripts/seedPlans.js.
export const fakePlanModel = (initial = []) => {
  const rows = new Map(initial.map((p) => [p.code, { ...p }]));
  return {
    rows,
    findOne: (q) => ({ lean: async () => (rows.has(q.code) ? { ...rows.get(q.code) } : null) }),
    updateOne: async (q, update, { upsert } = {}) => {
      if (!rows.has(q.code) && !upsert) return { matchedCount: 0 };
      rows.set(q.code, { ...(rows.get(q.code) ?? { code: q.code }), ...update.$set });
      return { matchedCount: 1 };
    },
  };
};

// ================= Stage 5 fakes: stores that enforce the same unique indexes as the real collections =================
const dupError = (what) => Object.assign(new Error(`E11000 duplicate key: ${what}`), { code: 11000 });
const tick = async (n = 2) => {
  for (let i = 0; i < n; i += 1) await Promise.resolve(); // lets concurrent callers interleave, like real I/O
};

export const fakeClock = (start = new Date("2026-03-01T10:00:00Z")) => {
  let current = start.getTime();
  return { now: () => new Date(current), advance: (ms) => void (current += ms), set: (d) => void (current = d.getTime()) };
};

export const fakeSubscriptionStore = () => {
  const rows = new Map();
  let n = 0;
  const stats = { writes: 0, conflicts: 0 };
  const copy = (r) => (r ? { ...r } : null);
  return {
    rows,
    stats,
    insert: async (doc) => {
      if (doc.isLive && [...rows.values()].some((r) => r.isLive && String(r.userId) === String(doc.userId))) throw dupError("one live per user");
      if (doc.providerSubscriptionId && [...rows.values()].some((r) => r.providerSubscriptionId === doc.providerSubscriptionId)) throw dupError("providerSubscriptionId");
      const row = { version: 0, ...doc, _id: `sub${++n}` };
      rows.set(row._id, row);
      return copy(row);
    },
    findById: async (id) => {
      await tick();
      return copy(rows.get(String(id)));
    },
    findByProviderId: async (id) => {
      await tick();
      return copy([...rows.values()].find((r) => r.providerSubscriptionId === id));
    },
    findLiveByUser: async (userId) => copy([...rows.values()].find((r) => r.isLive && String(r.userId) === String(userId))),
    listSweepCandidates: async ({ now }) =>
      [...rows.values()].filter(
        (r) =>
          (r.status === "incomplete" && now.getTime() - new Date(r.createdAt).getTime() >= 24 * 60 * 60 * 1000) ||
          (["active", "past_due"].includes(r.status) && r.currentPeriodEnd && new Date(r.currentPeriodEnd).getTime() <= now.getTime()),
      ).map(copy),
    listRenewing: async ({ from, to }) =>
      [...rows.values()].filter((r) => r.status === "active" && !r.cancelAtPeriodEnd && r.currentPeriodEnd && new Date(r.currentPeriodEnd) > from && new Date(r.currentPeriodEnd) <= to).map(copy),
    listReconcilable: async ({ now, limit }) =>
      [...rows.values()]
        .filter(
          (r) =>
            ["active", "past_due"].includes(r.status) ||
            (r.status === "incomplete" && now.getTime() - new Date(r.createdAt).getTime() <= 7 * 24 * 60 * 60 * 1000) ||
            (["canceled", "expired"].includes(r.status) && r.endedAt && now.getTime() - new Date(r.endedAt).getTime() <= 2 * 24 * 60 * 60 * 1000),
        )
        .sort((a, b) => (a.lastReconciledAt?.getTime() ?? 0) - (b.lastReconciledAt?.getTime() ?? 0))
        .slice(0, limit)
        .map(copy),
    touchReconciled: async (id, at) => void (rows.get(String(id)).lastReconciledAt = at),
    findLatestByUser: async (userId) =>
      copy([...rows.values()].filter((r) => String(r.userId) === String(userId)).sort((a, b) => String(b._id).localeCompare(String(a._id), undefined, { numeric: true }))[0]),
    updateIfVersion: async (id, version, patch) => {
      await tick();
      const row = rows.get(String(id));
      if (!row || row.version !== version) {
        stats.conflicts += 1;
        return false;
      }
      Object.assign(row, patch, { version: version + 1 });
      stats.writes += 1;
      return true;
    },
  };
};

export const fakePaymentStore = () => {
  const rows = new Map();
  let n = 0;
  const copy = (r) => (r ? { ...r } : null);
  const find = (pred) => copy([...rows.values()].find(pred));
  return {
    rows,
    insert: async (doc) => {
      await tick();
      if (doc.providerPaymentId && [...rows.values()].some((r) => r.providerPaymentId === doc.providerPaymentId)) throw dupError("providerPaymentId");
      const row = { refundedPaise: 0, receiptNumber: undefined, ...doc, _id: `pay${++n}`, createdAt: doc.createdAt ?? new Date() };
      rows.set(row._id, row);
      return copy(row);
    },
    findById: async (id) => find((r) => r._id === String(id)),
    findByProviderPaymentId: async (id) => find((r) => r.providerPaymentId === id),
    findByProviderOrderId: async (id) => find((r) => r.providerOrderId === id),
    update: async (id, patch) => {
      const row = rows.get(String(id));
      if (patch.providerPaymentId && [...rows.values()].some((r) => r._id !== row._id && r.providerPaymentId === patch.providerPaymentId)) throw dupError("providerPaymentId");
      Object.assign(row, patch);
    },
    listBySubscription: async (subscriptionId) => [...rows.values()].filter((r) => String(r.subscriptionId) === String(subscriptionId)).map(copy),
    listByUser: async ({ userId, skip, limit }) => {
      const all = [...rows.values()].filter((r) => String(r.userId) === String(userId)).sort((a, b) => String(b._id).localeCompare(String(a._id), undefined, { numeric: true }));
      return { items: all.slice(skip, skip + limit).map(copy), total: all.length };
    },
    supersedeOpenUpgrades: async (subscriptionId) => {
      for (const r of rows.values()) {
        if (r.subscriptionId === subscriptionId && r.kind === "upgrade_proration" && r.status === "created") Object.assign(r, { status: "failed", failureCode: "superseded", failureReason: "A newer upgrade was started" });
      }
    },
    setReceiptIfNone: async (id, receiptNumber) => {
      await tick();
      const row = rows.get(String(id));
      if (row.receiptNumber) return false;
      if ([...rows.values()].some((r) => r.receiptNumber === receiptNumber)) throw dupError("receiptNumber");
      row.receiptNumber = receiptNumber;
      return true;
    },
  };
};

export const fakeCounterStore = () => {
  const seqs = new Map();
  return { seqs, next: async (key) => (seqs.set(key, (seqs.get(key) ?? 0) + 1), seqs.get(key)) };
};

export const fakeUserLookup = (users = {}) => ({ findById: async (id) => users[String(id)] ?? null });

export const fakeLeaseStore = () => {
  const deleted = [];
  return { deleted, deleteByUserId: async (userId) => void deleted.push(String(userId)) };
};

// Records every call and enforces dedupeKey uniqueness like the real outbox (the real one swallows the duplicate).
export const fakeQueueEmail = () => {
  const sent = [];
  const keys = new Set();
  const fn = async (message) => {
    if (message.dedupeKey && keys.has(message.dedupeKey)) return null;
    if (message.dedupeKey) keys.add(message.dedupeKey);
    sent.push(message);
    return message;
  };
  fn.sent = sent;
  return fn;
};

export const fakeWebhookStore = () => {
  const rows = new Map();
  const copy = (r) => (r ? { ...r } : null);
  return {
    rows,
    insert: async (doc) => {
      await tick();
      if (rows.has(doc.eventId)) throw dupError("eventId");
      rows.set(doc.eventId, { ...doc });
      return copy(doc);
    },
    findByEventId: async (id) => copy(rows.get(id)),
    update: async (id, patch) => void Object.assign(rows.get(id), patch),
    claim: async (id, observed, patch) => {
      await tick();
      const row = rows.get(id);
      const same = row && row.status === observed.status && row.attempts === observed.attempts && (row.lockedUntil?.getTime() ?? null) === (observed.lockedUntil?.getTime() ?? null);
      if (!same) return null;
      Object.assign(row, patch, { attempts: row.attempts + 1 });
      return copy(row);
    },
    listRetryable: async ({ now, maxAttempts, limit }) =>
      [...rows.values()]
        .filter((r) => r.attempts < maxAttempts && (r.status === "failed" || (r.status === "processing" && r.lockedUntil && r.lockedUntil.getTime() < now.getTime())))
        .slice(0, limit)
        .map(copy),
  };
};

// Stream leases with the same rules as the unique { userId, sessionId } index. createdAt is the session's rank.
export const fakeStreamLeaseStore = () => {
  const rows = new Map();
  let n = 0;
  const key = (u, s) => `${u}|${s}`;
  const copy = (r) => (r ? { ...r } : null);
  return {
    rows,
    upsert: async ({ userId, sessionId, profileId, contentType, contentId, quality, lastSeenAt, expiresAt, now }) => {
      await tick();
      const k = key(userId, sessionId);
      const existing = rows.get(k);
      const row = existing
        ? Object.assign(existing, { profileId, contentType, contentId, quality, lastSeenAt, expiresAt })
        : { _id: `lease${String(++n).padStart(4, "0")}`, userId, sessionId, profileId, contentType, contentId, quality, lastSeenAt, expiresAt, createdAt: now };
      rows.set(k, row);
      return copy(row);
    },
    listUnexpired: async (userId, now) => {
      await tick();
      return [...rows.values()].filter((r) => String(r.userId) === String(userId) && r.expiresAt.getTime() > now.getTime()).map(copy);
    },
    findOne: async (userId, sessionId) => copy(rows.get(key(userId, sessionId))),
    renew: async (userId, sessionId, { lastSeenAt, expiresAt, now }) => {
      const row = rows.get(key(userId, sessionId));
      if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
      Object.assign(row, { lastSeenAt, expiresAt });
      return copy(row);
    },
    deleteOne: async (userId, sessionId) => void rows.delete(key(userId, sessionId)),
    deleteMany: async (userId) => {
      for (const [k, r] of rows) if (String(r.userId) === String(userId)) rows.delete(k);
    },
    deleteSessions: async (userId, sessionIds) => {
      for (const sid of sessionIds) rows.delete(key(userId, sid));
    },
  };
};

// Wires everything for the pipeline tests: simulated gateway + fake stores + fake clock.
export const buildBillingHarness = async ({ graceDays = 3, secret = "harness_secret" } = {}) => {
  const [{ createSimulatedProvider }, { createApplyEvent }, { createWebhookService }] = await Promise.all([
    import("../../services/billing/providers/simulatedProvider.js"),
    import("../../services/billing/applyEvent.js"),
    import("../../services/billing/webhookService.js"),
  ]);
  const clock = fakeClock();
  let n = 0;
  const provider = createSimulatedProvider({ secret, now: clock.now, random: () => String(++n).padStart(4, "0") });
  const plans = fakePlanStore([
    { code: "basic", name: "Basic", pricePaise: 14900, maxStreams: 1, maxQuality: 480, rank: 1, active: true, razorpayPlanId: "plan_basic" },
    { code: "standard", name: "Standard", pricePaise: 29900, maxStreams: 2, maxQuality: 720, rank: 2, active: true, razorpayPlanId: "plan_standard" },
    { code: "premium", name: "Premium", pricePaise: 49900, maxStreams: 4, maxQuality: 1080, rank: 3, active: true, razorpayPlanId: "plan_premium" },
  ]);
  const planLookup = {
    findByCode: (code) => plans.findByCode(code),
    listAll: async () => [...plans.rows.values()].map((p) => ({ ...p })),
    findByProviderPlanId: async (id) => [...plans.rows.values()].find((p) => p.razorpayPlanId === id) ?? null,
  };
  const subscriptions = fakeSubscriptionStore();
  const payments = fakePaymentStore();
  const counters = fakeCounterStore();
  const users = fakeUserLookup({ u1: { name: "Asha", email: "asha@example.com" }, u2: { name: "Ben", email: "ben@example.com" } });
  const leases = fakeLeaseStore();
  const queueEmail = fakeQueueEmail();
  const webhookEvents = fakeWebhookStore();
  const logs = [];
  const log = { error: (m) => logs.push(m), warn: (m) => logs.push(m), log: () => {} };
  const { applyEvent } = createApplyEvent({ subscriptions, payments, counters, plans: planLookup, users, leases, queueEmail, now: clock.now, graceDays, log });
  const webhookService = createWebhookService({ provider, webhookEvents, applyEvent, now: clock.now, log });

  // Creates an `incomplete` local subscription plus its gateway twin (what billingService.subscribe will do in 5b).
  const startSubscription = async ({ userId = "u1", planCode = "standard" } = {}) => {
    const plan = await plans.findByCode(planCode);
    const local = await subscriptions.insert({
      userId, planCode, priceSnapshotPaise: plan.pricePaise, status: "incomplete", isLive: true, provider: "simulated",
      currentPeriodStart: null, currentPeriodEnd: null, pastDueSince: null, cancelAtPeriodEnd: false, canceledAt: null, endedAt: null,
      pendingPlanCode: null, pendingChangeAt: null, lastEventAt: null, createdAt: clock.now(),
    });
    const { providerSubscriptionId } = await provider.createSubscription({ plan, providerPlanId: plan.razorpayPlanId, appSubscriptionId: local._id, userId });
    await subscriptions.updateIfVersion(local._id, 0, { providerSubscriptionId });
    return { id: local._id, providerSubscriptionId };
  };
  const { createBillingService } = await import("../../services/billing/billingService.js");
  const billing = createBillingService({ plans: planLookup, subscriptions, payments, users, leases, provider, applyEvent, queueEmail, now: clock.now, graceDays, log });
  const [{ createReconciliation }, { createMaintenance }] = await Promise.all([
    import("../../services/billing/reconciliation.js"),
    import("../../services/billing/maintenance.js"),
  ]);
  const reconciliation = createReconciliation({ plans: planLookup, subscriptions, payments, provider, applyEvent, now: clock.now, sleep: async () => {}, log });
  const maintenance = createMaintenance({ subscriptions, applyEvent, provider, webhookService, now: clock.now, graceDays, log });
  const [{ createEntitlementService }, { createStreamLeaseService }] = await Promise.all([
    import("../../services/entitlementService.js"),
    import("../../services/streamLeaseService.js"),
  ]);
  const renditions = {}; // contentId -> [{ quality, filename }]
  const loadRenditions = async (type, id) => renditions[id] ?? [];
  const leaseStore = fakeStreamLeaseStore();
  const base = createEntitlementService({ subscriptions, plans: planLookup, leases: null, loadRenditions, now: clock.now, graceDays, log });
  const streamLeases = createStreamLeaseService({ store: leaseStore, getEntitlement: base.getEntitlementForUser, ttlSeconds: 75, now: clock.now });
  const entitlement = createEntitlementService({ subscriptions, plans: planLookup, leases: streamLeases, loadRenditions, now: clock.now, graceDays, log });
  const deliver = (webhook) => webhookService.handle({ rawBody: webhook.rawBody, headers: webhook.headers });
  const normalize = (webhook) => provider.parseWebhook(webhook.rawBody, webhook.headers);

  return { entitlement, streamLeases, leaseStore, renditions, reconciliation, maintenance, billing, clock, provider, plans, subscriptions, payments, counters, users, leases, queueEmail, webhookEvents, logs, applyEvent, webhookService, startSubscription, deliver, normalize };
};
