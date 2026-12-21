/*
| Every date, status and money decision of the billing system, with NO I/O.
|
| Rules for this file (tests enforce them):
|  - imports only plain data from config/constants.js. No Mongoose, Express, env, models, or the clock.
|  - every function takes `now` as an argument. There is no Date.now() and no argument-less new Date() here.
|  - money is integer paise. Dates come in as Date | ISO string | epoch ms and leave as Date.
|  - nothing here throws for a bad *event* (a webhook that throws is retried forever by the gateway):
|    unknown or impossible transitions return an empty patch and an `ignored` reason.
|
| The services (stages 5 to 7) are thin wrappers: they load rows, call these functions, and write the result.
*/
import { QUALITY_LADDER, SUBSCRIPTION_STATUS as S } from "../../config/constants.js";

const DAY_MS = 24 * 60 * 60 * 1000;
export const INCOMPLETE_MAX_AGE_MS = DAY_MS; // D31: an abandoned checkout lives 24 hours
// Smallest order Razorpay accepts is 100 paise (Rs 1). Verify at build time (doc 2, section 3.1).
export const MIN_PRORATION_PAISE = 100;

// ---------- small helpers ----------
const toMs = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};
const toDate = (ms) => (ms === null ? null : new Date(ms));
const assertPaise = (name, value) => {
  if (!Number.isInteger(value) || value < 0) throw new TypeError(`${name} must be a non-negative integer (paise)`);
};
const idOf = (row) => String(row?._id ?? row?.id ?? "");
const graceMs = (graceDays) => (Number.isInteger(graceDays) && graceDays > 0 ? graceDays * DAY_MS : 0);

export const isLiveStatus = (status) =>
  status === S.INCOMPLETE || status === S.ACTIVE || status === S.PAST_DUE;
export const isTerminalStatus = (status) => status === S.CANCELED || status === S.EXPIRED;

// ---------- dates ----------
/*
| One calendar month later, in UTC, clamped to the last day of the target month:
| 31 Jan -> 28/29 Feb (not 3 Mar), 31 Mar -> 30 Apr. Time of day is kept.
| Note: renewals chain from the previous end date, so a clamped date stays clamped (31 Jan, 28 Feb, 28 Mar).
| That is accepted and matches how most gateways behave.
*/
export const addBillingPeriod = (date) => {
  const ms = toMs(date);
  if (ms === null) throw new TypeError("addBillingPeriod needs a valid date");
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(year, month, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()),
  );
};

// ---------- plans ----------
// By rank only. Never by price (a cheap plan can outrank an expensive one after a price edit).
export const classifyChange = (fromPlan, toPlan) => {
  const diff = (toPlan?.rank ?? 0) - (fromPlan?.rank ?? 0);
  return diff > 0 ? "upgrade" : diff < 0 ? "downgrade" : "same";
};

/*
| What to charge NOW to move to a dearer plan for the rest of the current period:
|   remaining = (periodEnd - now) / (periodEnd - periodStart), clamped to 0..1
|   charge    = round(new * remaining) - round(current * remaining)
| Never negative. A positive charge below 100 paise is raised to 100 (the gateway minimum).
*/
export const computeProration = ({ currentPricePaise, newPricePaise, periodStart, periodEnd, now }) => {
  assertPaise("currentPricePaise", currentPricePaise);
  assertPaise("newPricePaise", newPricePaise);
  const start = toMs(periodStart);
  const end = toMs(periodEnd);
  const at = toMs(now);
  if (start === null || end === null || at === null) throw new TypeError("computeProration needs valid dates");
  if (end <= start) return 0;
  const remaining = Math.min(1, Math.max(0, (end - at) / (end - start)));
  const charge = Math.round(newPricePaise * remaining) - Math.round(currentPricePaise * remaining);
  if (charge <= 0) return 0;
  return Math.max(MIN_PRORATION_PAISE, charge);
};

/*
| The numbers behind computeProration, for the "about how much?" preview:
|   creditPaise = the unused part of the current plan, amountPaise = the same part of the new plan,
|   chargePaise = what computeProration would charge (0 when there is nothing to charge).
| remainingDays is rounded up, so "0.2 days left" shows as 1.
*/
export const computeProrationBreakdown = ({ currentPricePaise, newPricePaise, periodStart, periodEnd, now }) => {
  const chargePaise = computeProration({ currentPricePaise, newPricePaise, periodStart, periodEnd, now });
  const start = toMs(periodStart);
  const end = toMs(periodEnd);
  const at = toMs(now);
  const remaining = end > start ? Math.min(1, Math.max(0, (end - at) / (end - start))) : 0;
  return {
    amountPaise: Math.round(newPricePaise * remaining),
    creditPaise: Math.round(currentPricePaise * remaining),
    chargePaise,
    remainingDays: Math.max(0, Math.ceil((end - at) / DAY_MS)),
  };
};

/*
| "May this subscription stream right now?" Derived from the STORED PERIOD END, not from a status flag a
| scheduler has to flip in time: if the scheduler is down for an hour, nobody gets free access beyond the
| grace window and nobody loses access they paid for.
|
| accessEndsAt: for a cancelling subscription, the period end. Otherwise the latest moment access can last
| without a successful renewal (period end + grace). null when not allowed.
| Limits come from the plan the user HOLDS, never from pendingPlanCode.
*/
export const computeEntitlement = ({ subscription, plan, now, graceDays = 0 }) => {
  const deny = (reason) => ({
    allowed: false,
    reason,
    planCode: subscription?.planCode ?? null,
    maxStreams: 0,
    maxQuality: null,
    inGrace: false,
    accessEndsAt: null,
  });

  if (!subscription) return deny("SUBSCRIPTION_REQUIRED");
  if (![S.ACTIVE, S.PAST_DUE].includes(subscription.status)) return deny("SUBSCRIPTION_REQUIRED");
  // Missing plan: deny, never default to premium. The caller logs it.
  if (!plan) return deny("PLAN_NOT_FOUND");

  const at = toMs(now);
  const end = toMs(subscription.currentPeriodEnd);
  if (at === null || end === null) return deny("SUBSCRIPTION_REQUIRED");

  const grant = ({ inGrace, accessEndsAt }) => ({
    allowed: true,
    reason: null,
    planCode: subscription.planCode,
    maxStreams: plan.maxStreams,
    maxQuality: plan.maxQuality,
    inGrace,
    accessEndsAt: toDate(accessEndsAt),
  });

  const cancelling = Boolean(subscription.cancelAtPeriodEnd);
  if (at < end) return grant({ inGrace: false, accessEndsAt: cancelling ? end : end + graceMs(graceDays) });
  // Period over. No grace for people who chose to leave.
  if (cancelling) return deny("SUBSCRIPTION_REQUIRED");
  const graceEnd = end + graceMs(graceDays);
  if (at < graceEnd) return grant({ inGrace: true, accessEndsAt: graceEnd });
  return deny("SUBSCRIPTION_REQUIRED");
};

// ---------- receipts ----------
export const formatReceiptNumber = (year, seq) => {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) throw new TypeError("year must be a 4-digit integer");
  if (!Number.isInteger(seq) || seq < 1) throw new TypeError("seq must be a positive integer");
  return `NFX-${year}-${String(seq).padStart(6, "0")}`;
};

// ---------- quality ----------
/*
| Ladder values at or below the plan cap that the content really has, ascending, no duplicates.
| Content with NO renditions (legacy single file) returns []. Whether that means "serve the original" is
| decided by qualityService in stage 7 (D25), because only it knows what the file is.
*/
export const allowedQualities = (planMaxQuality, renditions) => {
  if (!Array.isArray(renditions)) return [];
  const have = new Set(renditions.map((r) => r?.quality));
  return QUALITY_LADDER.filter((q) => q <= planMaxQuality && have.has(q));
};

// ---------- concurrent streams ----------
/*
| Rank-based admission. Input: every unexpired lease of the user INCLUDING the one just inserted.
| Sort by createdAt ascending (ties by _id); the first `maxStreams` are admitted, everyone else is a victim.
|
| Why rank and not a count: two requests inserting at the same instant both see two rows and both run this
| same sort, so both reach the same answer. "if count > max, reject myself" can reject both or admit both.
| After a downgrade the oldest leases keep their slots and the newest lose theirs at their next heartbeat.
|
| `mine` is my lease ({ _id } or { sessionId }). A lease that is not in the list is never admitted.
*/
export const admitLease = ({ leases, mine, maxStreams, now }) => {
  const at = toMs(now);
  const live = (Array.isArray(leases) ? leases : []).filter((l) => {
    const exp = toMs(l?.expiresAt);
    return exp !== null && at !== null && exp > at;
  });
  const created = (l) => toMs(l.createdAt) ?? 0;
  const sorted = [...live].sort((a, b) => created(a) - created(b) || (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0));

  if (!Number.isInteger(maxStreams) || maxStreams < 1) {
    return { admitted: false, victimIds: sorted.map(idOf) };
  }
  const isMine = (l) =>
    mine?._id !== undefined && mine?._id !== null ? idOf(l) === idOf(mine) : mine?.sessionId !== undefined && l.sessionId === mine.sessionId;

  const admittedRows = sorted.slice(0, maxStreams);
  const victimIds = sorted.slice(maxStreams).map(idOf);
  return { admitted: admittedRows.some(isMine), victimIds };
};

// ---------- state machine ----------
/*
| applyEventToSubscription({ subscription, event, now, graceDays }) -> { patch, effects, ignored? }
|
| `event` is the normalized shape every provider produces (doc 2, stage 4):
|   { eventId, type, createdAt, providerSubscriptionId, notes, payment, subscription, refund }
| Types: subscription.activated | subscription.charged | subscription.halted | subscription.cancelled |
|   subscription.completed | payment.captured | payment.failed | refund.processed |
|   internal.expire_incomplete | internal.end_cancelled | internal.expire_past_due
|
| `patch` = field changes (never `version`: applyEvent increments that). `effects` = work for applyEvent to do:
|   receipt:assign, price:snapshot, leases:revoke, email:subscription_started, email:payment_success,
|   email:payment_failed, email:plan_changed, email:subscription_canceled, email:subscription_expired
| `ignored` is a reason string when nothing changed. The payment row is recorded by applyEvent either way.
|
| Where this goes beyond the doc 2 table (each one closes a real hole; all are tested):
|  - subscription.charged with paidCount 1 is the INITIAL charge (the gateway sends it with `activated`):
|    on incomplete it activates, on active it is ignored. Otherwise it would roll the period forward twice.
|  - a charged event whose period end is not later than ours was already applied -> ignored.
|  - a cancelled/completed event for a subscription that cancels at period end, arriving BEFORE the period
|    end, is ignored: the end_cancelled sweep ends it on time, so access that was paid for is not cut short.
|  - subscription.halted does not expire at once (doc 1, D12: grace still applies). It moves to past_due,
|    and the expire_past_due sweep expires it after the grace days.
|  - upgrade-proration captures and refunds skip the stale-event rule: they are idempotent on their own
|    (the plan either already is the target or it is not).
*/
const ignore = (reason, extra = {}) => ({ patch: {}, effects: [], ignored: reason, ...extra });

const endPatch = ({ status, endedAtMs, canceledAtMs = null }) => ({
  status,
  isLive: false,
  endedAt: toDate(endedAtMs),
  ...(canceledAtMs !== null ? { canceledAt: toDate(canceledAtMs) } : {}),
});

export const applyEventToSubscription = ({ subscription, event, now, graceDays = 0 }) => {
  const at = toMs(now);
  if (!subscription || !event || typeof event.type !== "string" || at === null) return ignore("invalid_input");

  const type = event.type;
  const status = subscription.status;
  const isInternal = type.startsWith("internal.");
  const eventMs = toMs(event.createdAt) ?? at;
  const lastEventMs = toMs(subscription.lastEventAt);
  const periodEndMs = toMs(subscription.currentPeriodEnd);
  const cancelling = Boolean(subscription.cancelAtPeriodEnd);
  // An upgrade-proration payment (captured or failed) is told apart by the notes we put on the gateway order.
  const isProration = (type === "payment.captured" || type === "payment.failed") && event.notes?.kind === "upgrade";
  const stamp = isInternal ? {} : lastEventMs === null || eventMs > lastEventMs ? { lastEventAt: toDate(eventMs) } : {};

  // 1. A late event never resurrects an ended subscription. Only the payment row is recorded.
  if (isTerminalStatus(status)) return ignore("terminal");

  // 2. Internal sweeps are driven by the clock, not by gateway ordering.
  if (type === "internal.expire_incomplete") {
    const created = toMs(subscription.createdAt);
    if (status !== S.INCOMPLETE) return ignore("not_incomplete");
    if (created === null || at - created < INCOMPLETE_MAX_AGE_MS) return ignore("too_new");
    return { patch: endPatch({ status: S.CANCELED, endedAtMs: at, canceledAtMs: at }), effects: [] };
  }
  if (type === "internal.end_cancelled") {
    if (![S.ACTIVE, S.PAST_DUE].includes(status) || !cancelling) return ignore("not_cancelling");
    if (periodEndMs === null || at < periodEndMs) return ignore("period_not_over");
    return { patch: endPatch({ status: S.CANCELED, endedAtMs: periodEndMs }), effects: ["leases:revoke"] };
  }
  if (type === "internal.expire_past_due") {
    if (![S.ACTIVE, S.PAST_DUE].includes(status) || cancelling) return ignore("not_expirable");
    if (periodEndMs === null || at < periodEndMs + graceMs(graceDays)) return ignore("grace_not_over");
    return {
      patch: endPatch({ status: S.EXPIRED, endedAtMs: at }),
      effects: ["email:subscription_expired", "leases:revoke"],
    };
  }

  // 3. Refunds change the payment row only (D23).
  if (type === "refund.processed") return ignore("refund_recorded");

  // 4. Out-of-order gateway events: payments are still recorded, status and period fields are not touched.
  if (!isProration && lastEventMs !== null && eventMs < lastEventMs) return ignore("stale_event");

  const sub = event.subscription ?? null;
  const planOverride = sub?.planCode && sub.planCode !== subscription.planCode ? sub.planCode : null;

  const activate = () => {
    const startMs = toMs(sub?.currentStart) ?? toMs(event.payment?.capturedAt) ?? at;
    const endMs = toMs(sub?.currentEnd) ?? addBillingPeriod(startMs).getTime();
    const effects = [];
    if (event.payment) effects.push("receipt:assign");
    effects.push("email:subscription_started");
    const patch = {
      status: S.ACTIVE,
      isLive: true,
      currentPeriodStart: toDate(startMs),
      currentPeriodEnd: toDate(endMs),
      pastDueSince: null,
      ...stamp,
    };
    if (planOverride) {
      patch.planCode = planOverride;
      effects.push("price:snapshot");
    }
    return { patch, effects };
  };

  switch (type) {
    case "subscription.activated":
      if (status === S.INCOMPLETE) return activate();
      return ignore("already_active");

    case "payment.captured": {
      if (isProration) {
        if (status !== S.ACTIVE) return ignore("proration_needs_active");
        const target = event.notes?.toPlanCode;
        if (!target) return ignore("missing_target_plan");
        if (target === subscription.planCode) return { patch: {}, effects: ["receipt:assign"], ignored: "already_applied" };
        return {
          patch: { planCode: target, pendingPlanCode: null, pendingChangeAt: null, ...stamp },
          effects: ["receipt:assign", "price:snapshot", "email:plan_changed"],
        };
      }
      if (status === S.INCOMPLETE) return activate();
      // Already live: the activation event may have arrived first without a payment, so make sure it has a receipt.
      return { patch: {}, effects: event.payment ? ["receipt:assign"] : [], ignored: "payment_recorded" };
    }

    case "subscription.charged": {
      const initialCharge = sub?.paidCount === 1;
      if (status === S.INCOMPLETE) return activate();
      if (initialCharge) return ignore("initial_charge");
      if (![S.ACTIVE, S.PAST_DUE].includes(status)) return ignore("unsupported_transition");

      const newEndFromEvent = toMs(sub?.currentEnd);
      if (newEndFromEvent !== null && periodEndMs !== null && newEndFromEvent <= periodEndMs) {
        return ignore("already_applied");
      }
      const startMs = toMs(sub?.currentStart) ?? periodEndMs ?? at;
      const endMs = newEndFromEvent ?? addBillingPeriod(startMs).getTime();
      const effects = ["receipt:assign", "email:payment_success"];
      const patch = {
        status: S.ACTIVE,
        isLive: true,
        currentPeriodStart: toDate(startMs),
        currentPeriodEnd: toDate(endMs),
        pastDueSince: null,
        ...stamp,
      };
      // A scheduled downgrade lands with the renewal that starts the new cycle.
      const pendingMs = toMs(subscription.pendingChangeAt);
      if (subscription.pendingPlanCode && pendingMs !== null && pendingMs <= startMs) {
        patch.planCode = subscription.pendingPlanCode;
        patch.pendingPlanCode = null;
        patch.pendingChangeAt = null;
        effects.push("price:snapshot");
      } else if (planOverride) {
        // Convergence: the gateway already bills another plan (e.g. a scheduled change our timer missed).
        patch.planCode = planOverride;
        effects.push("price:snapshot");
      }
      return { patch, effects };
    }

    case "payment.failed": {
      if (status === S.INCOMPLETE) return ignore("initial_payment_failed"); // the user can retry checkout
      if (isProration) return ignore("proration_failed"); // nothing changed; the user retries in the UI
      if (status === S.ACTIVE) {
        return { patch: { status: S.PAST_DUE, pastDueSince: toDate(at), ...stamp }, effects: ["email:payment_failed"] };
      }
      if (status === S.PAST_DUE) return { patch: { ...stamp }, effects: ["email:payment_failed"], ignored: "already_past_due" };
      return ignore("unsupported_transition");
    }

    case "subscription.halted": {
      // The gateway gave up retrying. D12: the grace period still applies, so no immediate expiry.
      if (status === S.ACTIVE) return { patch: { status: S.PAST_DUE, pastDueSince: toDate(at), ...stamp }, effects: [] };
      if (status === S.PAST_DUE) return { patch: { ...stamp }, effects: [], ignored: "already_past_due" };
      return ignore("unsupported_transition");
    }

    case "subscription.cancelled":
    case "subscription.completed": {
      if (status === S.INCOMPLETE) return { patch: { ...endPatch({ status: S.CANCELED, endedAtMs: at, canceledAtMs: at }), ...stamp }, effects: [] };
      if (![S.ACTIVE, S.PAST_DUE].includes(status)) return ignore("unsupported_transition");
      if (cancelling && periodEndMs !== null && at < periodEndMs) return ignore("cancel_waits_for_period_end");
      const endedAtMs = cancelling && periodEndMs !== null ? periodEndMs : at;
      const effects = ["leases:revoke"];
      // Our own cancel API already queued the email. Only a provider-side cancel (dashboard) needs one.
      if (type === "subscription.cancelled" && !cancelling && !toMs(subscription.canceledAt)) {
        effects.unshift("email:subscription_canceled");
      }
      return {
        patch: {
          ...endPatch({ status: S.CANCELED, endedAtMs, canceledAtMs: toMs(subscription.canceledAt) ?? at }),
          ...stamp,
        },
        effects,
      };
    }

    default:
      return ignore("unsupported_event");
  }
};

// ---------- time-based sweeps ----------
/*
| Which subscriptions need a clock-driven change. Returns [{ subscriptionId, action }]; maintenance.js
| (stage 6) feeds each one through applyEvent as an internal event.
| A scheduled DOWNGRADE is not a sweep: the renewal event applies it.
*/
export const sweepActions = ({ subscriptions, now, graceDays = 0 }) => {
  const at = toMs(now);
  if (at === null) return [];
  const actions = [];
  for (const sub of Array.isArray(subscriptions) ? subscriptions : []) {
    const id = idOf(sub);
    const end = toMs(sub.currentPeriodEnd);
    if (sub.status === S.INCOMPLETE) {
      const created = toMs(sub.createdAt);
      if (created !== null && at - created >= INCOMPLETE_MAX_AGE_MS) actions.push({ subscriptionId: id, action: "expire_incomplete" });
    } else if ([S.ACTIVE, S.PAST_DUE].includes(sub.status) && end !== null) {
      if (sub.cancelAtPeriodEnd) {
        if (at >= end) actions.push({ subscriptionId: id, action: "end_cancelled" });
      } else if (at >= end + graceMs(graceDays)) {
        actions.push({ subscriptionId: id, action: "expire_past_due" });
      }
    }
  }
  return actions;
};
