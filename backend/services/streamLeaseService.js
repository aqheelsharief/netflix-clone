/*
| Concurrent-stream control. One lease per LOGIN SESSION (userId + sessionId), not per profile or tab.
| A lease lives LEASE_TTL_SECONDS (75 s) and is renewed by a heartbeat every ~30 s. Leases exist only to count
| concurrent streams: progress saves are per profile, skip when paused and are not authoritative.
|
| Insert first, then count (no transactions): every contender writes its row and then reads all unexpired rows.
| admitLease ranks them oldest-first by createdAt (ties by id), so every contender reaches the same verdict
| and a race can never let max+1 streams through.
*/
import HttpError from "../utils/HttpError.js";
import { admitLease } from "./billing/pure.js";

const limitReached = (maxStreams) =>
  new HttpError(409, "Too many devices are streaming on this plan", "STREAM_LIMIT_REACHED", { maxStreams });

export const createStreamLeaseService = ({ store, getEntitlement, ttlSeconds, now, enrich = null }) => {
  const expiry = (at) => new Date(at.getTime() + ttlSeconds * 1000);

  const admit = async ({ userId, sessionId, profileId, content, quality = null, maxStreams, now: at = now() }) => {
    // A lapsed lease must not keep its old rank: a device coming back after sleeping joins as the NEWEST, so it
    // can never push out a stream that took its slot in the meantime.
    const previous = await store.findOne(userId, sessionId);
    if (previous && new Date(previous.expiresAt).getTime() <= at.getTime()) await store.deleteOne(userId, sessionId);
    const lease = await store.upsert({
      userId,
      sessionId,
      profileId,
      contentType: content.contentType,
      contentId: content.contentId,
      quality,
      lastSeenAt: at,
      expiresAt: expiry(at),
      now: at,
    });
    const leases = await store.listUnexpired(userId, at);
    const mine = leases.find((l) => l.sessionId === sessionId) ?? lease;
    const { admitted } = admitLease({ leases, mine, maxStreams, now: at });
    if (!admitted) {
      await store.deleteOne(userId, sessionId);
      throw limitReached(maxStreams);
    }
    return { expiresAt: lease.expiresAt, maxStreams };
  };

  const release = async ({ userId, sessionId }) => {
    await store.deleteOne(userId, sessionId);
  };
  const releaseAllForUser = async (userId) => {
    await store.deleteMany(userId);
  };
  // Logout and session revoke: these sessions can no longer play, whatever their tokens say.
  const releaseSessions = async (userId, sessionIds) => {
    if (sessionIds.length) await store.deleteSessions(userId, sessionIds);
  };

  const heartbeat = async ({ userId, sessionId, content = null, isAdmin = false, now: at = now() }) => {
    if (isAdmin) return { ok: true, expiresAt: expiry(at), maxStreams: null };

    // Re-check the subscription every time: this is what cuts playback off after access ends.
    const entitlement = await getEntitlement({ userId, now: at });
    if (!entitlement.allowed) {
      await store.deleteOne(userId, sessionId);
      throw new HttpError(402, "A subscription is required to keep watching", "SUBSCRIPTION_REQUIRED");
    }

    const renewed = await store.renew(userId, sessionId, { lastSeenAt: at, expiresAt: expiry(at), now: at });
    if (!renewed) {
      // Laptop slept or the tab was throttled past the TTL: come back in if there is room.
      if (!content?.profileId || !content?.contentType || !content?.contentId) {
        throw new HttpError(403, "Your stream session expired. Please press play again.", "STREAM_LEASE_EXPIRED");
      }
      const admitted = await admit({
        userId, sessionId, profileId: content.profileId, content, quality: content.quality ?? null,
        maxStreams: entitlement.maxStreams, now: at,
      });
      return { ok: true, expiresAt: admitted.expiresAt, maxStreams: entitlement.maxStreams };
    }

    // A plan downgrade takes effect here: if we no longer fit under the new limit, we are the one that stops.
    const leases = await store.listUnexpired(userId, at);
    const mine = leases.find((l) => l.sessionId === sessionId) ?? renewed;
    if (!admitLease({ leases, mine, maxStreams: entitlement.maxStreams, now: at }).admitted) {
      await store.deleteOne(userId, sessionId);
      throw limitReached(entitlement.maxStreams);
    }
    return { ok: true, expiresAt: renewed.expiresAt, maxStreams: entitlement.maxStreams };
  };

  const isLeaseAlive = async ({ userId, sessionId, now: at = now() }) => {
    const lease = await store.findOne(userId, sessionId);
    return Boolean(lease && new Date(lease.expiresAt).getTime() > at.getTime());
  };

  // For the "who is watching" line on the account page.
  const listActive = async (userId, at = now()) => {
    const leases = await store.listUnexpired(userId, at);
    return enrich ? enrich(leases) : leases.map((l) => ({ sessionId: l.sessionId, contentType: l.contentType, contentId: String(l.contentId) }));
  };

  // deleteByUserId lets this service be handed to applyEvent as its `leases` dependency (effect leases:revoke).
  return { admit, release, releaseAllForUser, releaseSessions, heartbeat, isLeaseAlive, listActive, deleteByUserId: releaseAllForUser };
};
