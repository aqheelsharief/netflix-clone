/*
| HMAC helpers shared by the Razorpay and the simulated provider (same rules, so the simulated gateway
| exercises the real signature code paths).
|
|  checkout, subscription:  HMAC-SHA256(secret, paymentId + "|" + subscriptionId)
|  checkout, order:         HMAC-SHA256(secret, orderId + "|" + paymentId)
|  webhook:                 HMAC-SHA256(webhookSecret, RAW request body bytes), hex, header x-razorpay-signature
|
| Every comparison is constant-time on equal-length hex buffers. Lengths are checked FIRST because
| crypto.timingSafeEqual THROWS on a length mismatch, and a throw here would turn a bad signature into a 500.
| Verifiers return false for anything odd (missing, wrong type, wrong length, non-hex, empty secret).
*/
import crypto from "node:crypto";

export const hmacHex = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
export const sha256Hex = (data) => crypto.createHash("sha256").update(data).digest("hex");

export const safeEqualHex = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length === 0 || a.length !== b.length || a.length % 2 !== 0) return false;
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
};

const isId = (value) => typeof value === "string" && value.length > 0 && !value.includes("|");

export const checkoutSigningString = ({ kind, paymentId, subscriptionId, orderId }) => {
  if (kind === "subscription" && isId(paymentId) && isId(subscriptionId)) return `${paymentId}|${subscriptionId}`;
  if (kind === "order" && isId(paymentId) && isId(orderId)) return `${orderId}|${paymentId}`;
  return null;
};

export const signCheckout = (secret, fields) => {
  const text = checkoutSigningString(fields);
  if (!secret || !text) throw new TypeError("signCheckout needs a secret and valid ids");
  return hmacHex(secret, text);
};

export const verifyCheckoutSignature = (secret, fields) => {
  const text = checkoutSigningString(fields ?? {});
  if (!secret || !text) return false;
  return safeEqualHex(hmacHex(secret, text), fields.signature);
};

export const verifyWebhookSignature = (secret, rawBody, signature) => {
  if (!secret) return false; // never accept anything when no secret is configured
  const bytes = Buffer.isBuffer(rawBody) ? rawBody : typeof rawBody === "string" ? Buffer.from(rawBody) : null;
  if (!bytes) return false;
  return safeEqualHex(hmacHex(secret, bytes), signature);
};
