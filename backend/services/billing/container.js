/*
| THE composition root for billing (doc 4, 1.1). The only place that wires Mongo stores, the payment gateway,
| the email outbox and the clock into the billing services. Controllers, routes, jobs and scripts get their services
| from here; tests build their own container from fakes with createContainer(overrides).
|
|   createContainer()            -> real Mongo stores + configured gateway (what the app uses)
|   createContainer({ ... })     -> any dependency below can be replaced (stores, provider, queueEmail, now, ...)
|
| The real container is built lazily on first use, so importing the app never reads gateway secrets or touches
| the database. `lazy*` helpers below call into it at request time.
*/
import { env } from "../../config/env.js";
import { createBillingService } from "./billingService.js";
import { createApplyEvent } from "./applyEvent.js";
import { createWebhookService } from "./webhookService.js";
import { createMaintenance } from "./maintenance.js";
import { createReconciliation } from "./reconciliation.js";
import { createSimulateService } from "./simulateService.js";
import { createStreamsOverview } from "./streamsOverview.js";
import { getProvider } from "./providers/index.js";
import { createSimulatedRestore } from "./providers/simulatedRestore.js";
import {
  mongoSubscriptionStore, mongoPaymentStore, mongoCounterStore, mongoPlanLookup, mongoUserLookup,
  mongoWebhookEventStore, mongoStreamLeaseStore,
} from "./stores.js";
import * as entitlementModule from "../entitlementService.js";
import { createEntitlementService } from "../entitlementService.js";
import { createStreamLeaseService } from "../streamLeaseService.js";
import { createRenditionLoader } from "../qualityService.js";
import { queueEmail as realQueueEmail } from "../emailService.js";
import Session from "../../models/Session.js";
import Profile from "../../models/Profile.js";
import Movie from "../../models/Movie.js";
import Episode from "../../models/Episode.js";

export const createContainer = (o = {}) => {
  const now = o.now ?? (() => new Date());
  const graceDays = o.graceDays ?? env.BILLING_GRACE_DAYS;
  const log = o.log ?? console;
  const queueEmail = o.queueEmail ?? realQueueEmail;

  const subscriptions = o.subscriptions ?? mongoSubscriptionStore();
  const payments = o.payments ?? mongoPaymentStore();
  const plans = o.plans ?? mongoPlanLookup();
  const users = o.users ?? mongoUserLookup();
  const counters = o.counters ?? mongoCounterStore();
  const webhookEvents = o.webhookEvents ?? mongoWebhookEventStore();
  const provider = o.provider ?? getProvider();
  // The simulated gateway forgets everything on restart; let it rebuild a subscription from our database when acted on.
  provider.setRestore?.(createSimulatedRestore({ subscriptions, plans, payments }));

  // Entitlements and stream leases. With no overrides this reuses the instances the Task 2 mint path already
  // imports, so there is exactly one set of them in the running app.
  let entitlement;
  let streamLeases;
  let leaseStore;
  if (o.streamLeases && o.entitlement) {
    ({ streamLeases, entitlement } = o);
    leaseStore = o.leaseStore;
  } else if (o.leaseStore || o.loadRenditions) {
    leaseStore = o.leaseStore ?? mongoStreamLeaseStore();
    const loadRenditions = o.loadRenditions ?? createRenditionLoader({ Movie, Episode });
    const base = createEntitlementService({ subscriptions, plans, leases: null, loadRenditions, now, graceDays, log });
    streamLeases = createStreamLeaseService({ store: leaseStore, getEntitlement: base.getEntitlementForUser, ttlSeconds: env.LEASE_TTL_SECONDS, now });
    entitlement = createEntitlementService({ subscriptions, plans, leases: streamLeases, loadRenditions, now, graceDays, log });
  } else {
    streamLeases = entitlementModule.streamLeases;
    entitlement = {
      getEntitlementForUser: entitlementModule.getEntitlementForUser,
      assertCanStream: entitlementModule.assertCanStream,
      admitStream: entitlementModule.admitStream,
    };
    leaseStore = mongoStreamLeaseStore();
  }

  const { applyEvent } = createApplyEvent({ subscriptions, payments, counters, plans, users, leases: streamLeases, queueEmail, now, graceDays, log });
  const billing = createBillingService({ plans, subscriptions, payments, users, leases: streamLeases, provider, applyEvent, queueEmail, now, graceDays });
  const webhookService = createWebhookService({ provider, webhookEvents, applyEvent, now, log });
  const maintenance = createMaintenance({
    subscriptions, applyEvent, provider, webhookService, now, graceDays, simulatedAutoRenew: o.simulatedAutoRenew ?? env.SIMULATED_AUTO_RENEW, log,
  });
  const reconciliation = createReconciliation({ plans, subscriptions, payments, provider, applyEvent, now, sleep: o.sleep, log });
  const simulate = createSimulateService({ provider, webhookService, subscriptions, payments, maintenance, getMine: (a) => billing.getMySubscription(a), now, log, schedule: o.schedule });

  // "Who is watching on my plan": a lease view with identity enrich returns the raw rows.
  const leaseView = createStreamLeaseService({
    store: leaseStore, getEntitlement: entitlement.getEntitlementForUser, ttlSeconds: env.LEASE_TTL_SECONDS, now, enrich: (rows) => rows,
  });
  const streamsOverview = createStreamsOverview({
    listLeases: (userId, at) => leaseView.listActive(userId, at),
    findSessions: o.findSessions ?? ((userId, sids) => (sids.length ? Session.find({ user: userId, sid: { $in: sids } }).select("sid deviceLabel").lean() : [])),
    findProfiles: o.findProfiles ?? ((userId, ids) => (ids.length ? Profile.find({ user: userId, _id: { $in: ids } }).select("name").lean() : [])),
    findTitles: o.findTitles ?? ((type, ids) => (ids.length ? (type === "episode" ? Episode : Movie).find({ _id: { $in: ids } }).select("title").lean() : [])),
    getEntitlement: entitlement.getEntitlementForUser,
    now,
  });

  return {
    provider, plans, subscriptions, payments, users, queueEmail, now,
    applyEvent, billing, webhookService, maintenance, reconciliation, simulate,
    entitlement, streamLeases, streamsOverview,
  };
};

// ---- the real container, built on first use ----
let real = null;
export const getContainer = () => (real ??= createContainer());

export const lazyBilling = new Proxy({}, { get: (_t, method) => (...args) => getContainer().billing[method](...args) });
export const lazySimulate = new Proxy({}, { get: (_t, method) => (...args) => getContainer().simulate[method](...args) });
export const lazyHandleWebhook = (args) => getContainer().webhookService.handle(args);
export const lazyGetStreams = (args) => getContainer().streamsOverview(args);
