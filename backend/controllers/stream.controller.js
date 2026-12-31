import { z } from "zod";
import { can, isAdminRole } from "../config/permissions.js";
import Session from "../models/Session.js";
import Movie from "../models/Movie.js";
import Episode from "../models/Episode.js";
import HttpError from "../utils/HttpError.js";
import { env } from "../config/env.js";
import { QUALITY_LADDER } from "../config/constants.js";
import { requireOwnedProfile } from "../services/profileAccess.js";
import { assertPlayableType, getPlayable } from "../services/contentResolver.js";
import { assertCanStream, admitStream, streamLeases } from "../services/entitlementService.js";
import { createRenditionLoader, renditionFileFor } from "../services/qualityService.js";
import { canProfileWatch } from "../utils/maturity.js";
import { signStreamToken, verifyStreamToken } from "../utils/streamToken.js";
import { statVideoFile } from "../utils/videoFile.js";
import { streamFile } from "../utils/streamFile.js";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

export const mintSchema = z.object({
  profileId: z.string().optional(),
  contentType: z.string().default("movie"),
  contentId: z.string().regex(OBJECT_ID, "contentId is not valid"),
  // Admin-only: preview a title (even an unpublished one) without a profile.
  preview: z.boolean().optional(),
  // Optional: the quality the player asks for. Above the plan cap it is refused (403 QUALITY_NOT_ALLOWED).
  quality: z.number().int().refine((q) => QUALITY_LADDER.includes(q), "quality is not available").optional(),
});

/*
| The three stream controllers, built from injected collaborators so request-level tests can run against fakes.
| The wired instance at the bottom is what the app uses; the old named exports (mintStreamToken, streamVideo)
| still exist and behave as before for existing importers.
*/
export const createStreamController = ({
  requireProfile = requireOwnedProfile,
  playableType = assertPlayableType,
  loadPlayable = getPlayable,
  canStream = assertCanStream,
  admit = admitStream,
  leases = streamLeases,
  loadRenditions = createRenditionLoader({ Movie, Episode }),
  statFile = statVideoFile,
  sendFile = streamFile,
  sessionAlive = (sid) => Session.exists({ sid, revokedAt: null, expiresAt: { $gt: new Date() } }),
  config = env,
  now = () => new Date(),
} = {}) => {
  /*
  |--------------------------------------------------------------------------
  | POST /api/stream/token      (logged in)
  |--------------------------------------------------------------------------
  | Everything that decides "may this person watch this?" happens HERE, once:
  | session (protect) -> profile is theirs -> title exists + is published ->
  | profile's maturity limit -> subscription + quality (Task 4) -> file exists ->
  | stream slot (Task 4) -> signed token. Then we hand out a short-lived signed video URL.
  */
  const mintStreamToken = async (req, res) => {
    const { profileId, contentType, contentId, preview, quality } = req.body;
    playableType(contentType);

    let profile = null;
    let content;
    let access = null; // { entitlement, grantedQuality, availableQualities, rendition } (not for admin previews)

    if (preview) {
      if (!can(req.user.role, "content:read")) {
        throw new HttpError(403, "Admin access required", "FORBIDDEN");
      }
      content = await loadPlayable(contentType, contentId, { allowUnpublished: true });
    } else {
      profile = await requireProfile(profileId, req.user._id);
      content = await loadPlayable(contentType, contentId);

      if (!canProfileWatch(profile, content.maturityRating)) {
        throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
      }
      access = await canStream({ user: req.user, profile, content, requestedQuality: quality ?? null });
    }

    // Fail now (404/422) instead of handing out a URL that cannot play. Checked BEFORE the slot is taken,
    // so a missing file never burns one of the plan's concurrent streams.
    await statFile(access ? access.rendition.videoUrl : content.videoUrl);

    // Admin previews and admins in general hold no lease (D26); everyone else takes a slot or gets 409.
    const lease = access
      ? await admit({ user: req.user, session: req.session, profile, content, grantedQuality: access.grantedQuality, entitlement: access.entitlement })
      : null;

    const { token, expiresAt } = signStreamToken({
      userId: req.user._id,
      profileId: profile?._id,
      contentType,
      contentId: content.contentId,
      sessionId: req.session?.sid ?? null,
      preview: preview === true,
      quality: access ? access.grantedQuality : null,
      leased: lease !== null,
    });

    res.status(200).json({
      success: true,
      // Relative to the API origin (the frontend adds it). The token is the only credential.
      url: `/api/stream/${content.contentId}?t=${encodeURIComponent(token)}`,
      expiresAt,
      ttlSec: config.STREAM_TOKEN_TTL_SEC,
      contentType,
      quality: access ? access.grantedQuality : null,
      availableQualities: access ? access.availableQualities : [],
      maxStreams: access?.entitlement?.maxStreams ?? null,
    });
  };

  /*
  | POST /api/stream/lease/heartbeat  (logged in; profile ownership checked here)
  | The body ids only let the service re-admit a lease that expired while a tab slept. They grant nothing:
  | file access comes only from the stream token. 402 when access ended (lease deleted), 409 when over the limit.
  */
  const heartbeat = async (req, res) => {
    const { profileId, contentType, contentId } = req.validated.body;
    const profile = await requireProfile(profileId, req.user._id);
    const result = await leases.heartbeat({
      userId: req.user._id,
      sessionId: req.session?.sid,
      isAdmin: isAdminRole(req.user.role),
      content: { profileId: profile._id, contentType, contentId },
    });
    res.json({ success: true, ok: true, expiresAt: result.expiresAt, maxStreams: result.maxStreams });
  };

  // POST /api/stream/lease/release: best effort, always 204 (also when there is no lease).
  const release = async (req, res) => {
    if (req.session?.sid) await leases.release({ userId: req.user._id, sessionId: req.session.sid });
    res.status(204).end();
  };

  /*
  |--------------------------------------------------------------------------
  | GET | HEAD /api/stream/:id?t=TOKEN      (the token is the only credential)
  |--------------------------------------------------------------------------
  | Order: token (must carry q) -> optional session check -> live lease -> title -> file for the TOKEN's quality
  | -> range logic. The lease is NOT extended here: only the heartbeat does that, so an abandoned player
  | cannot hold a slot just by keeping a connection open. The quality never comes from the query string.
  */
  const streamVideo = async (req, res) => {
    // Development only: one line per request. Never logs the token (?t=), only the title id.
    if (process.env.NODE_ENV !== "production") {
      const started = Date.now();
      res.on("close", () => {
        console.log(
          `[stream] ${req.method} ${req.params.id} range=${req.headers.range || "-"} -> ${res.statusCode} (${Date.now() - started} ms)`,
        );
      });
    }

    const claims = verifyStreamToken(req.query.t, { contentId: req.params.id }, { requireQuality: true, now: now() });

    // Optional strict mode: a signed-out device stops streaming immediately instead of
    // when its token expires (costs one indexed query per request).
    if (config.STREAM_CHECK_SESSION && claims.sessionId) {
      if (!(await sessionAlive(claims.sessionId))) throw new HttpError(401, "This session was signed out", "SESSION_REVOKED");
    }

    // Leased tokens (everyone except admins and admin previews) must find their lease alive.
    if (claims.leaseRequired) {
      const alive = claims.sessionId && (await leases.isLeaseAlive({ userId: claims.userId, sessionId: claims.sessionId, now: now() }));
      if (!alive) throw new HttpError(403, "Your stream session expired. Please press play again.", "STREAM_LEASE_EXPIRED");
    }

    // Look the title up again: it may have been unpublished or deleted after the token was issued.
    const content = await loadPlayable(claims.contentType, req.params.id, { allowUnpublished: claims.preview });
    const renditions = claims.quality === null ? [] : await loadRenditions(claims.contentType, req.params.id);
    const videoUrl = renditionFileFor({ content: { ...content, renditions }, quality: claims.quality });
    if (!videoUrl) throw new HttpError(422, "This video cannot be streamed", "VIDEO_UNAVAILABLE");
    const file = await statFile(videoUrl);

    await sendFile(req, res, file);
  };

  return { mintStreamToken, heartbeat, release, streamVideo };
};

const wired = createStreamController();
export const { mintStreamToken, heartbeat, release, streamVideo } = wired;
