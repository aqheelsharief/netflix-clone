// requirePermission("users:write"): 403 unless the role holds EVERY listed permission. Use after protect.
import HttpError from "../utils/HttpError.js";
import { can, PERMISSIONS } from "../config/permissions.js";
import { actorFrom } from "../services/auditService.js";
import { liveAudit } from "./auditOnSuccess.js";

// Staff and users who are refused leave a trace (the service throttles to one per actor and route per minute).
export const noteDenied = (req, required, audit = liveAudit) => {
  try {
    const route = `${req.method} ${req.baseUrl ?? ""}${req.route?.path ?? ""}`;
    Promise.resolve(audit.recordDenied({ actor: actorFrom(req), required, route })).catch(() => {});
  } catch (error) {
    console.error(`[audit] audit_write_failed: ${error.message}`);
  }
};

export const requirePermission = (permission, { audit = liveAudit } = {}) => {
  const required = [permission].flat();
  // A typo must stop the boot, not silently leave a route that nobody (or everybody) can use.
  for (const name of required) {
    if (!Object.hasOwn(PERMISSIONS, name)) throw new Error(`Unknown permission: ${name}`);
  }
  const guard = (req, res, next) => {
    if (!req.user) return next(new HttpError(401, "Not authorized", "UNAUTHENTICATED"));
    const missing = required.find((name) => !can(req.user.role, name));
    if (!missing) return next();
    noteDenied(req, missing, audit);
    return next(new HttpError(403, "You do not have permission for this action", "FORBIDDEN", { required: missing }));
  };
  guard.permission = required; // read by tests/adminRouteGuards.test.js
  return guard;
};

export default requirePermission;
