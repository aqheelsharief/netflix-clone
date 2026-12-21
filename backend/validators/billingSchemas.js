import { z } from "zod";
import { PLAN_CODES, QUALITY_LADDER } from "../config/constants.js";

/*
| Input schemas for /api/billing/* and the stream lease routes.
| Body schemas are STRICT: an unknown key is a 400, so a client cannot sneak userId, amount or status in.
| Messages never echo the rejected value.
*/
const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const GATEWAY_ID = /^[A-Za-z0-9_]{1,64}$/;
const SIGNATURE = /^[a-fA-F0-9]{64}$/;

const objectId = (name) => z.string({ error: `${name} is required` }).regex(OBJECT_ID, `${name} is not valid`);
const gatewayId = (name) => z.string({ error: `${name} is required` }).regex(GATEWAY_ID, `${name} is not valid`);

export const planCode = z.enum(Object.values(PLAN_CODES), { error: "Unknown plan code" });

export const subscribeBody = z.strictObject({ planCode });

// One schema serves razorpay and simulated mode (same field names and id charset).
export const verifyBody = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({
      kind: z.literal("subscription"),
      razorpay_payment_id: gatewayId("razorpay_payment_id"),
      razorpay_subscription_id: gatewayId("razorpay_subscription_id"),
      razorpay_signature: z.string({ error: "razorpay_signature is required" }).regex(SIGNATURE, "razorpay_signature is not valid"),
    }),
    z.strictObject({
      kind: z.literal("order"),
      razorpay_order_id: gatewayId("razorpay_order_id"),
      razorpay_payment_id: gatewayId("razorpay_payment_id"),
      razorpay_signature: z.string({ error: "razorpay_signature is required" }).regex(SIGNATURE, "razorpay_signature is not valid"),
    }),
  ],
  { error: "kind must be subscription or order" },
);

export const upgradeBody = z.strictObject({ toPlanCode: planCode });
export const downgradeBody = z.strictObject({ toPlanCode: planCode });
export const upgradeQuoteQuery = z.strictObject({ toPlanCode: planCode });

export const paymentsQuery = z.strictObject({
  page: z.coerce.number({ error: "page must be a number" }).int("page must be a whole number").min(1, "page must be at least 1").default(1),
  limit: z.coerce.number({ error: "limit must be a number" }).int("limit must be a whole number").min(1, "limit must be at least 1").max(50, "limit must be at most 50").default(10),
});

export const paymentIdParam = z.strictObject({ paymentId: objectId("paymentId") });

export const leaseBody = z.strictObject({
  profileId: objectId("profileId"),
  contentType: z.enum(["movie", "episode"], { error: "contentType must be movie or episode" }),
  contentId: objectId("contentId"),
});
export const leaseReleaseBody = z.strictObject({});

// For the existing Task 2 mint schema: a quality must be one of the pre-made renditions.
export const qualityField = z
  .number({ error: "quality must be a number" })
  .refine((q) => QUALITY_LADDER.includes(q), "quality is not available")
  .optional();

// Simulate routes. Strict: a user id or provider id in the body is a 400, so nobody can drive another account.
const outcome = z.enum(["success", "failure"], { error: "outcome must be success or failure" });
export const simulateBody = z.strictObject({ outcome });
export const simulatePayBody = z.strictObject({
  target: z.enum(["subscription", "order"], { error: "target must be subscription or order" }),
  outcome,
  webhook: z.enum(["now", "delayed", "never"], { error: "webhook must be now, delayed or never" }).default("now"),
});
export const simulateRenewalBody = z.strictObject({ outcome });
export const simulateEmptyBody = z.strictObject({});
export const simulateAdvanceBody = z.strictObject({
  days: z.number({ error: "days must be a number" }).int("days must be a whole number").min(1, "days must be at least 1").max(60, "days must be at most 60"),
});
