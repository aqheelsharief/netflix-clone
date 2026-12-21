import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { QUALITY_LADDER } from "../config/constants.js";
import HttpError from "./HttpError.js";

// A <video> tag cannot send an Authorization header, so the video URL itself carries a
// short-lived signed token (?t=...). It is bound to ONE user, profile and title, signed with
// its own secret, and carries purpose "stream" so a login JWT can never be used here
// (and a stream token can never be used as a login).

const invalid = () => new HttpError(401, "This video link is not valid", "STREAM_TOKEN_INVALID");
const expired = () => new HttpError(401, "This video link has expired", "STREAM_TOKEN_EXPIRED");

export const signStreamToken = (
  { userId, profileId = null, contentType, contentId, sessionId = null, preview = false, quality = undefined, leased = false },
  { now = new Date(), ttlSec = env.STREAM_TOKEN_TTL_SEC, secret = env.STREAM_TOKEN_SECRET } = {},
) => {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + ttlSec;
  const token = jwt.sign(
    {
      purpose: "stream",
      uid: String(userId),
      pid: profileId ? String(profileId) : null,
      ct: contentType,
      cid: String(contentId),
      sid: sessionId,
      pv: preview === true, // admin preview: may play unpublished titles
      // Granted quality (null = legacy single file); the file route picks the file from THIS, never the query.
      ...(quality !== undefined ? { q: quality } : {}),
      // A stream lease was taken, so the file route must find it alive (admins hold none).
      ...(leased === true ? { ls: true } : {}),
      iat,
      exp,
    },
    secret,
    { algorithm: "HS256" },
  );
  return { token, expiresAt: new Date(exp * 1000) };
};

// Throws 401 STREAM_TOKEN_EXPIRED / STREAM_TOKEN_INVALID. Returns the claims.
export const verifyStreamToken = (
  token,
  { contentId },
  { now = new Date(), secret = env.STREAM_TOKEN_SECRET, requireQuality = false } = {},
) => {
  if (typeof token !== "string" || !token) throw invalid();

  let claims;
  try {
    claims = jwt.verify(token, secret, {
      algorithms: ["HS256"],
      clockTimestamp: Math.floor(now.getTime() / 1000),
    });
  } catch (error) {
    throw error.name === "TokenExpiredError" ? expired() : invalid();
  }

  if (claims.purpose !== "stream" || !claims.uid || !claims.ct) throw invalid();
  if (String(claims.cid) !== String(contentId)) throw invalid();

  // q: absent only on tokens minted before billing existed (they expire within the token TTL). The file route
  // asks for requireQuality, so it refuses them; q present must be null or a real ladder value.
  const hasQuality = Object.prototype.hasOwnProperty.call(claims, "q");
  if (requireQuality && !hasQuality) throw invalid();
  if (hasQuality && claims.q !== null && !QUALITY_LADDER.includes(claims.q)) throw invalid();

  return {
    userId: claims.uid,
    profileId: claims.pid,
    contentType: claims.ct,
    contentId: claims.cid,
    sessionId: claims.sid || null,
    preview: claims.pv === true,
    ...(hasQuality ? { quality: claims.q } : {}),
    ...(claims.ls === true ? { leaseRequired: true } : {}),
  };
};
