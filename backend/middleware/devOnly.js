import { env } from "../config/env.js";
import HttpError from "../utils/HttpError.js";

// Simulate routes only work with the built-in fake gateway and never in production.
// 404 (not 403) so the routes do not advertise themselves. Second lock: the router is not mounted at all
// when allowed() is false.
export const simulateAllowed = (e = env) => e.PAYMENT_MODE === "simulated" && !e.isProduction;

export const devOnly = (envSource = env) => (req, res, next) => {
  if (!simulateAllowed(envSource)) return next(new HttpError(404, "Not found", "NOT_FOUND"));
  return next();
};

export default devOnly;
