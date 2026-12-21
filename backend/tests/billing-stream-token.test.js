import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "j".repeat(40);
process.env.SECURITY_TOKEN_SECRET = "s".repeat(40);
process.env.STREAM_TOKEN_SECRET = "t".repeat(40);

const { signStreamToken, verifyStreamToken } = await import("../utils/streamToken.js");
const { renditionFileFor } = await import("../services/qualityService.js");

const CID = "64b7f0f0f0f0f0f0f0f0f0f0";
const NOW = new Date("2026-11-22T10:00:00Z");
const sign = (extra = {}) => signStreamToken({ userId: "u1", profileId: "p1", contentType: "movie", contentId: CID, sessionId: "sid1", ...extra }, { now: NOW, ttlSec: 600 });
const verify = (token, opts = {}) => verifyStreamToken(token, { contentId: CID }, { now: NOW, ...opts });

test("the granted quality and the lease flag ride inside the signed token", () => {
  const claims = verify(sign({ quality: 720, leased: true }).token);
  assert.equal(claims.quality, 720);
  assert.equal(claims.leaseRequired, true);
});

test("a null quality (legacy single file) is valid; no lease flag means none is required", () => {
  const claims = verify(sign({ quality: null }).token, { requireQuality: true });
  assert.equal(claims.quality, null);
  assert.equal(claims.leaseRequired, undefined);
});

test("the file route (requireQuality) refuses tokens minted before billing, which carry no q", () => {
  const old = sign().token;
  assert.doesNotThrow(() => verify(old)); // Task 2 behavior unchanged for callers that do not ask
  assert.throws(() => verify(old, { requireQuality: true }), { code: "STREAM_TOKEN_INVALID" });
});

test("a q that is not on the ladder is rejected even when correctly signed", () => {
  for (const q of [999, "720", 0, -1, 721]) {
    const token = jwt.sign({ purpose: "stream", uid: "u1", pid: "p1", ct: "movie", cid: CID, sid: "sid1", pv: false, q, iat: 1795341600, exp: 1795342200 }, process.env.STREAM_TOKEN_SECRET, { algorithm: "HS256" });
    assert.throws(() => verify(token), { code: "STREAM_TOKEN_INVALID" }, `q=${q}`);
  }
});

test("renditionFileFor picks the file from the q claim", () => {
  const content = { videoUrl: "/uploads/videos/m.mp4", renditions: [{ quality: 480, filename: "m-480.mp4" }, { quality: 720, filename: "m-720.mp4" }] };
  assert.equal(renditionFileFor({ content, quality: 720 }), "/uploads/videos/m-720.mp4");
  assert.equal(renditionFileFor({ content, quality: 1080 }), null);
  assert.equal(renditionFileFor({ content, quality: null }), "/uploads/videos/m.mp4");
});
