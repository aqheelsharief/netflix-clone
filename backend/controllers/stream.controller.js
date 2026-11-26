import { z } from "zod";
import Session from "../models/Session.js";
import HttpError from "../utils/HttpError.js";
import { env } from "../config/env.js";
import { requireOwnedProfile } from "../services/profileAccess.js";
import { assertPlayableType, getPlayable } from "../services/contentResolver.js";
import { assertCanStream } from "../services/entitlementService.js";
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
});

/*
|--------------------------------------------------------------------------
| POST /api/stream/token      (logged in)
|--------------------------------------------------------------------------
| Everything that decides "may this person watch this?" happens HERE, once:
| session (protect) -> profile is theirs -> title exists + is published ->
| profile's maturity limit -> plan/entitlement (Task 4) -> file exists.
| Then we hand out a short-lived signed video URL.
*/
export const mintStreamToken = async (req, res) => {
  const { profileId, contentType, contentId, preview } = req.body;
  assertPlayableType(contentType);

  let profile = null;
  let content;

  if (preview) {
    if (req.user.role !== "admin") {
      throw new HttpError(403, "Admin access required", "FORBIDDEN");
    }
    content = await getPlayable(contentType, contentId, { allowUnpublished: true });
  } else {
    profile = await requireOwnedProfile(profileId, req.user._id);
    content = await getPlayable(contentType, contentId);

    if (!canProfileWatch(profile, content.maturityRating)) {
      throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
    }
    await assertCanStream({ user: req.user, profile, content });
  }

  // Fail now (404/422) instead of handing out a URL that cannot play.
  await statVideoFile(content.videoUrl);

  const { token, expiresAt } = signStreamToken({
    userId: req.user._id,
    profileId: profile?._id,
    contentType,
    contentId: content.contentId,
    sessionId: req.session?.sid ?? null,
    preview: preview === true,
  });

  res.status(200).json({
    success: true,
    // Relative to the API origin (the frontend adds it). The token is the only credential.
    url: `/api/stream/${content.contentId}?t=${encodeURIComponent(token)}`,
    expiresAt,
    ttlSec: env.STREAM_TOKEN_TTL_SEC,
    contentType,
  });
};

/*
|--------------------------------------------------------------------------
| GET | HEAD /api/stream/:id?t=TOKEN      (the token is the only credential)
|--------------------------------------------------------------------------
*/
export const streamVideo = async (req, res) => {
  // Development only: one line per request. Never logs the token (?t=), only the title id.
  if (process.env.NODE_ENV !== "production") {
    const started = Date.now();
    res.on("close", () => {
      console.log(
        `[stream] ${req.method} ${req.params.id} range=${req.headers.range || "-"} -> ${res.statusCode} (${Date.now() - started} ms)`,
      );
    });
  }

  const claims = verifyStreamToken(req.query.t, { contentId: req.params.id });

  // Optional strict mode: a signed-out device stops streaming immediately instead of
  // when its token expires (costs one indexed query per request).
  if (env.STREAM_CHECK_SESSION && claims.sessionId) {
    const alive = await Session.exists({
      sid: claims.sessionId,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    });
    if (!alive) throw new HttpError(401, "This session was signed out", "SESSION_REVOKED");
  }

  // Look the title up again: it may have been unpublished or deleted after the token was issued.
  const content = await getPlayable(claims.contentType, req.params.id, {
    allowUnpublished: claims.preview,
  });
  const file = await statVideoFile(content.videoUrl);

  await streamFile(req, res, file);
};
