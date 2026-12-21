import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { rateLimitHandler } from "./rateLimit.middleware.js";

/*
| Billing limiters. Authenticated ones go AFTER protect so they count per USER.
| Chain order: protect -> limiter -> validate -> controller.
| Tests pass an override ({ limit }, or { skip: () => true }); nothing here reads NODE_ENV.
*/
const MIN = 60 * 1000;
const byUser = (req) => (req.user ? `u:${req.user._id}` : ipKeyGenerator(req.ip));
const byIp = (req) => ipKeyGenerator(req.ip);

export const createLimiter = ({ windowMs, limit, keyGenerator, message, skipSuccessfulRequests = false, ...override }) =>
  rateLimit({
    standardHeaders: "draft-7",
    legacyHeaders: false,
    windowMs,
    limit,
    keyGenerator,
    skipSuccessfulRequests,
    handler: rateLimitHandler(message),
    ...override,
  });

export const createBillingLimiters = (override = {}) => {
  const o = (name) => override[name] ?? {};
  return {
    publicRead: createLimiter({ windowMs: MIN, limit: 120, keyGenerator: byIp, message: "Too many requests. Try again in a moment.", ...o("publicRead") }),
    billingRead: createLimiter({ windowMs: MIN, limit: 120, keyGenerator: byUser, message: "Too many requests. Try again in a moment.", ...o("billingRead") }),
    billingWrite: createLimiter({ windowMs: 10 * MIN, limit: 20, keyGenerator: byUser, message: "Too many billing changes. Try again in a few minutes.", ...o("billingWrite") }),
    billingVerify: createLimiter({ windowMs: 10 * MIN, limit: 30, keyGenerator: byUser, message: "Too many payment checks. Try again in a few minutes.", ...o("billingVerify") }),
    leaseHeartbeat: createLimiter({ windowMs: MIN, limit: 30, keyGenerator: byUser, message: "Too many playback pings. Slow down.", ...o("leaseHeartbeat") }),
    leaseRelease: createLimiter({ windowMs: MIN, limit: 30, keyGenerator: byUser, message: "Too many requests. Slow down.", ...o("leaseRelease") }),
    // Only REJECTED webhook calls count, so a gateway retry storm of good events is never throttled.
    webhookFailures: createLimiter({ windowMs: 10 * MIN, limit: 50, keyGenerator: byIp, skipSuccessfulRequests: true, message: "Too many rejected webhook calls.", ...o("webhookFailures") }),
    simulate: createLimiter({ windowMs: MIN, limit: 60, keyGenerator: byUser, message: "Too many simulator calls. Slow down.", ...o("simulate") }),
  };
};

export const billingLimiters = createBillingLimiters();
export default billingLimiters;
