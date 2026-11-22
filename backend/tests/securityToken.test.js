import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "j".repeat(40);
process.env.SECURITY_TOKEN_SECRET = "s".repeat(40);

const { createSecurityToken, consumeSecurityToken } = await import("../utils/securityToken.js");

// In-memory stand-in for the SecurityToken collection (same semantics: atomic claim).
const fakeStore = () => {
  const rows = new Map();
  return {
    rows,
    create: async (doc) => void rows.set(doc.jti, { ...doc, usedAt: null }),
    findOneAndUpdate: async (filter, update) => {
      const row = rows.get(filter.jti);
      if (!row || row.purpose !== filter.purpose || row.usedAt !== null || !(row.expiresAt > filter.expiresAt.$gt)) return null;
      row.usedAt = update.$set.usedAt;
      return row;
    },
  };
};

const base = new Date("2026-11-20T10:00:00Z");
const make = (store, extra = {}) =>
  createSecurityToken({ purpose: "revoke", userId: "u1", sessionId: "s1", ttlSec: 3600, ...extra }, { store, now: base });

test("valid token is consumed once; the second use fails", async () => {
  const store = fakeStore();
  const { token } = await make(store);
  const out = await consumeSecurityToken(token, "revoke", { store, now: base });
  assert.equal(out.userId, "u1");
  assert.equal(out.sessionId, "s1");
  await assert.rejects(consumeSecurityToken(token, "revoke", { store, now: base }), { code: "LINK_INVALID", status: 400 });
});

test("tampered signature fails with the same generic error", async () => {
  const store = fakeStore();
  const { token } = await make(store);
  const bad = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
  await assert.rejects(consumeSecurityToken(bad, "revoke", { store, now: base }), { code: "LINK_INVALID" });
  // the real token is still usable: tampering must not burn it
  await consumeSecurityToken(token, "revoke", { store, now: base });
});

test("tampered payload (different user) fails", async () => {
  const store = fakeStore();
  const { token } = await make(store);
  const [h, , sig] = token.split(".");
  const evil = Buffer.from(JSON.stringify({ purpose: "revoke", uid: "attacker", jti: "x", exp: 9999999999 })).toString("base64url");
  await assert.rejects(consumeSecurityToken(`${h}.${evil}.${sig}`, "revoke", { store, now: base }), { code: "LINK_INVALID" });
});

test("wrong purpose fails (a revoke link can't reset a password and vice versa)", async () => {
  const store = fakeStore();
  const { token } = await make(store);
  await assert.rejects(consumeSecurityToken(token, "reset", { store, now: base }), { code: "LINK_INVALID" });
});

test("expired token fails", async () => {
  const store = fakeStore();
  const { token } = await make(store, { ttlSec: 60 });
  const later = new Date(base.getTime() + 61_000);
  await assert.rejects(consumeSecurityToken(token, "revoke", { store, now: later }), { code: "LINK_INVALID" });
});

test("a login JWT (signed with JWT_SECRET) is not accepted as a security token", async () => {
  const store = fakeStore();
  const loginJwt = jwt.sign({ userId: "u1", sid: "x", purpose: "revoke", uid: "u1", jti: "j" }, process.env.JWT_SECRET, { expiresIn: "7d" });
  await assert.rejects(consumeSecurityToken(loginJwt, "revoke", { store, now: base }), { code: "LINK_INVALID" });
});

test("token that was never stored fails; garbage input fails", async () => {
  const store = fakeStore();
  const { token } = await make(fakeStore()); // stored elsewhere
  await assert.rejects(consumeSecurityToken(token, "revoke", { store, now: base }), { code: "LINK_INVALID" });
  for (const junk of [undefined, null, "", "abc", {}, 42]) {
    await assert.rejects(consumeSecurityToken(junk, "revoke", { store, now: base }), { code: "LINK_INVALID" });
  }
});

test("concurrent double-click: exactly one request wins", async () => {
  const store = fakeStore();
  const { token } = await make(store);
  const results = await Promise.allSettled([
    consumeSecurityToken(token, "revoke", { store, now: base }),
    consumeSecurityToken(token, "revoke", { store, now: base }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
});

import { resetResendKey as _resendKey } from "../utils/securityToken.js";

test("reset resend key: one per user per 10-minute window, different users and windows differ", () => {
  const t = new Date("2026-11-21T10:00:00Z");
  const inSameWindow = new Date("2026-11-21T10:09:59Z");
  const nextWindow = new Date("2026-11-21T10:10:00Z");
  assert.equal(_resendKey("u1", t), _resendKey("u1", inSameWindow));
  assert.notEqual(_resendKey("u1", t), _resendKey("u1", nextWindow));
  assert.notEqual(_resendKey("u1", t), _resendKey("u2", t));
});
