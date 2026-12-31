// "May this user stream this title right now, and at what quality?"
//
// Order: admin bypass (D26) -> subscription (402 SUBSCRIPTION_REQUIRED) -> quality cap (403 QUALITY_NOT_ALLOWED).
// assertCanStream is READ-ONLY. The stream slot is taken separately by admitStream, after the file check,
// so a missing video can never burn a slot.
import { isAdminRole } from "../config/permissions.js";
import HttpError from "../utils/HttpError.js";
import { env } from "../config/env.js";
import { QUALITY_LADDER } from "../config/constants.js";
import { computeEntitlement } from "./billing/pure.js";
import { mongoSubscriptionStore, mongoPlanLookup, mongoStreamLeaseStore } from "./billing/stores.js";
import { chooseRendition, createRenditionLoader } from "./qualityService.js";
import { createStreamLeaseService } from "./streamLeaseService.js";
import Movie from "../models/Movie.js";
import Episode from "../models/Episode.js";

const TOP_QUALITY = QUALITY_LADDER[QUALITY_LADDER.length - 1];

export const createEntitlementService = ({
  subscriptions,
  plans,
  leases,
  loadRenditions,
  now = () => new Date(),
  graceDays = 0,
  log = console,
}) => {
  // One indexed query for the live subscription plus one plan lookup. No caching: it only runs at stream start
  // and on heartbeats.
  const getEntitlementForUser = async ({ userId, now: at = now() }) => {
    const subscription = await subscriptions.findLiveByUser(userId);
    if (!subscription) return { allowed: false, reason: "SUBSCRIPTION_REQUIRED" };
    const plan = await plans.findByCode(subscription.planCode);
    if (!plan) log.error(`[entitlement] plan ${subscription.planCode} missing for subscription ${subscription._id}`);
    return computeEntitlement({ subscription, plan, now: at, graceDays });
  };

  const assertCanStream = async ({ user, profile, content, requestedQuality = null }) => {
    void profile;
    const isAdmin = isAdminRole(user?.role);
    let entitlement;
    if (isAdmin) {
      entitlement = { allowed: true, admin: true, reason: null, maxStreams: null, maxQuality: TOP_QUALITY, inGrace: false, accessEndsAt: null };
    } else {
      entitlement = await getEntitlementForUser({ userId: user._id });
      if (!entitlement.allowed) throw new HttpError(402, "A subscription is required to watch", "SUBSCRIPTION_REQUIRED");
    }

    const renditions = content.renditions ?? (await loadRenditions(content.contentType, content.contentId));
    const rendition = chooseRendition({
      content: { ...content, renditions },
      requestedQuality,
      planMaxQuality: entitlement.maxQuality,
      log,
    });
    return { entitlement, grantedQuality: rendition.quality, availableQualities: rendition.availableQualities, rendition };
  };

  // Takes the stream slot. Called AFTER statVideoFile. Admins are not counted (D26).
  const admitStream = async ({ user, session, profile, content, grantedQuality, entitlement }) => {
    if (isAdminRole(user?.role)) return null;
    const sessionId = session?.sid;
    if (!sessionId) throw new HttpError(401, "Please sign in again", "UNAUTHORIZED");
    const rules = entitlement ?? (await getEntitlementForUser({ userId: user._id }));
    if (!rules.allowed) throw new HttpError(402, "A subscription is required to watch", "SUBSCRIPTION_REQUIRED");
    return leases.admit({
      userId: user._id,
      sessionId,
      profileId: profile._id,
      content: { contentType: content.contentType, contentId: content.contentId },
      quality: grantedQuality ?? null,
      maxStreams: rules.maxStreams,
    });
  };

  return { getEntitlementForUser, assertCanStream, admitStream };
};

// ---- the wired instance the app uses ----
const subscriptions = mongoSubscriptionStore();
const plans = mongoPlanLookup();
const now = () => new Date();

// getEntitlement is shared with the lease heartbeat, so a plan change takes effect at the next heartbeat.
const defaultEntitlement = createEntitlementService({
  subscriptions,
  plans,
  leases: null,
  loadRenditions: createRenditionLoader({ Movie, Episode }),
  now,
  graceDays: env.BILLING_GRACE_DAYS,
});
export const streamLeases = createStreamLeaseService({
  store: mongoStreamLeaseStore(),
  getEntitlement: defaultEntitlement.getEntitlementForUser,
  ttlSeconds: env.LEASE_TTL_SECONDS,
  now,
});
const wired = createEntitlementService({
  subscriptions,
  plans,
  leases: streamLeases,
  loadRenditions: createRenditionLoader({ Movie, Episode }),
  now,
  graceDays: env.BILLING_GRACE_DAYS,
});

export const { getEntitlementForUser, assertCanStream, admitStream } = wired;
