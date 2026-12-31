import HttpError from "../utils/HttpError.js";
import { isStaff } from "../config/permissions.js";
import { noteDenied } from "./requirePermission.js";
import { liveAudit } from "./auditOnSuccess.js";

export const createRequireStaff = ({ audit = liveAudit } = {}) => (req, res, next) => {
  if (!req.user) return next(new HttpError(401, "Not authorized", "UNAUTHENTICATED"));
  if (isStaff(req.user.role)) return next();
  noteDenied(req, "staff", audit);
  return next(new HttpError(403, "Staff access only", "FORBIDDEN"));
};

export default createRequireStaff();
