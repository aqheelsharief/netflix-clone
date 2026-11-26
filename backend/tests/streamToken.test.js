import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "j".repeat(40);
process.env.SECURITY_TOKEN_SECRET = "s".repeat(40);
process.env.STREAM_TOKEN_SECRET = "t".repeat(40);

const { signStreamToken, verifyStreamToken } = await import("../utils/streamToken.js");

const CID = "64b7f0f0f0f0f0f0f0f0f0f0";
const NOW = new Date("2026-11-22T10:00:00Z");
const sign = (extra = {}, opts = {}) =>
  signStreamToken(
    { userId: "u1", profileId: "p1", contentType: "movie", contentId: CID, sessionId: "sid1", ...extra },
    { now: NOW, ttlSec: 600, ...opts },
  );

test("a valid token verifies and returns the bound ids", () => {
  const { token, expiresAt } = sign();
  assert.equal(expiresAt.toISOString(), "2026-11-22T10:10:00.000Z");
  const claims = verifyStreamToken(token, { contentId: CID }, { now: NOW });
  assert.deepEqual(claims, {
    userId: "u1",
    profileId: "p1",
    contentType: "movie",
    contentId: CID,
    sessionId: "sid1",
    preview: false,
  });
});

test("expired token -> STREAM_TOKEN_EXPIRED (401)", () => {
  const { token } = sign();
  const later = new Date(NOW.getTime() + 601 * 1000);
  assert.throws(() => verifyStreamToken(token, { contentId: CID }, { now: later }), {
    status: 401,
    code: "STREAM_TOKEN_EXPIRED",
  });
});

test("still valid one second before expiry", () => {
  const { token } = sign();
  const almost = new Date(NOW.getTime() + 599 * 1000);
  assert.doesNotThrow(() => verifyStreamToken(token, { contentId: CID }, { now: almost }));
});

test("tampered token -> STREAM_TOKEN_INVALID", () => {
  const { token } = sign();
  const flipped = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
  assert.throws(() => verifyStreamToken(flipped, { contentId: CID }, { now: NOW }), { status: 401, code: "STREAM_TOKEN_INVALID" });
});

test("token for another title is refused", () => {
  const { token } = sign();
  assert.throws(() => verifyStreamToken(token, { contentId: "64b7f0f0f0f0f0f0f0f0f0f1" }, { now: NOW }), {
    code: "STREAM_TOKEN_INVALID",
  });
});

test("a normal login JWT (other secret, no purpose) is refused", () => {
  const login = jwt.sign({ userId: "u1", sid: "sid1" }, process.env.JWT_SECRET, { expiresIn: "7d" });
  assert.throws(() => verifyStreamToken(login, { contentId: CID }), { code: "STREAM_TOKEN_INVALID" });
});

test("a token signed with the right secret but another purpose is refused", () => {
  const wrong = jwt.sign(
    { purpose: "revoke", uid: "u1", ct: "movie", cid: CID },
    process.env.STREAM_TOKEN_SECRET,
    { expiresIn: "10m" },
  );
  assert.throws(() => verifyStreamToken(wrong, { contentId: CID }), { code: "STREAM_TOKEN_INVALID" });
});

test("alg=none and other algorithms are refused", () => {
  const none = [
    Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url"),
    Buffer.from(JSON.stringify({ purpose: "stream", uid: "u1", ct: "movie", cid: CID, exp: 9999999999 })).toString("base64url"),
    "",
  ].join(".");
  assert.throws(() => verifyStreamToken(none, { contentId: CID }), { code: "STREAM_TOKEN_INVALID" });
});

test("missing / empty / non-string token", () => {
  for (const bad of [undefined, "", null, ["a", "b"], 42]) {
    assert.throws(() => verifyStreamToken(bad, { contentId: CID }), { code: "STREAM_TOKEN_INVALID" });
  }
});

test("preview tokens (admin) carry preview=true and no profile", () => {
  const { token } = sign({ profileId: null, preview: true });
  const claims = verifyStreamToken(token, { contentId: CID }, { now: NOW });
  assert.equal(claims.preview, true);
  assert.equal(claims.profileId, null);
});
