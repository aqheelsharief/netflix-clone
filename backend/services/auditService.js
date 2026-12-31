// The ONLY file that creates audit rows (tests/auditAppendOnly.test.js enforces it).
import AuditLog from "../models/AuditLog.js";
import { AUDIT_ACTIONS } from "../config/constants.js";
import { redactDetails } from "../utils/redact.js";
import { getClientIp, maskIp } from "../utils/clientInfo.js";
import { parseListQuery, buildListResponse } from "../utils/listQuery.js";
import { auditAdminView } from "../utils/serializers/admin.js";

const DENIED_WINDOW_MS = 60000;
const DENIED_MAX_KEYS = 5000;

// Services never see `req`. Controllers build this once and pass it down.
export const actorFrom = (req) => ({
  id: req.user._id,
  email: req.user.email,
  role: req.user.role,
  ipMasked: maskIp(getClientIp(req)),
  userAgent: String(req.headers?.["user-agent"] ?? "").slice(0, 200),
});

export const LIST_SPEC = Object.freeze({
  sortable: ["createdAt", "action"],
  defaultSort: "createdAt:desc",
  filters: { action: [...AUDIT_ACTIONS], actor: "id", targetType: "string", targetId: "string", result: ["success", "failure", "partial"] },
  dateField: "createdAt",
});

export const createAuditService = ({ model = AuditLog, now = () => Date.now(), log = console } = {}) => {
  let failures = 0;
  const denied = new Map();

  // Never throws: a failed audit write must not undo the action that already happened (D29).
  const record = async ({ actor, action, targetType = "", targetId = "", targetLabel = "", summary = "", meta = null, result = "success" }) => {
    try {
      if (!AUDIT_ACTIONS.includes(action)) throw new Error("unknown audit action");
      await model.create({
        actor: actor.id,
        actorEmail: actor.email ?? "",
        actorRole: actor.role,
        action,
        targetType,
        targetId: String(targetId ?? ""),
        targetLabel: String(targetLabel ?? "").slice(0, 200),
        summary: String(summary ?? "").slice(0, 300),
        meta: redactDetails(meta),
        result,
        ipMasked: actor.ipMasked ?? "Unknown",
        userAgent: actor.userAgent ?? "",
      });
      return true;
    } catch (error) {
      failures += 1;
      log.error(`[audit] audit_write_failed action=${action}: ${error.message}`);
      return false;
    }
  };

  // A refused staff request: at most one row per actor + route per minute.
  const recordDenied = async ({ actor, required, route }) => {
    const key = `${actor.id}|${route}`;
    const at = now();
    if (at - (denied.get(key) ?? -Infinity) < DENIED_WINDOW_MS) return false;
    denied.delete(key);
    denied.set(key, at);
    if (denied.size > DENIED_MAX_KEYS) denied.delete(denied.keys().next().value);
    return record({ actor, action: "access.denied", targetType: "route", targetLabel: route, meta: { required }, result: "failure" });
  };

  const list = async (query) => {
    const { filter, sort, skip, limit, page } = parseListQuery(query, LIST_SPEC);
    const [rows, total] = await Promise.all([model.find(filter).sort(sort).skip(skip).limit(limit).lean(), model.countDocuments(filter)]);
    return buildListResponse(rows.map(auditAdminView), total, page, limit);
  };

  const exportQuery = async (query) => {
    const { filter, sort } = parseListQuery(query, LIST_SPEC);
    return { total: await model.countDocuments(filter), cursor: model.find(filter).sort(sort).lean().cursor() };
  };

  return { record, recordDenied, list, exportQuery, failureCount: () => failures };
};

export const auditService = createAuditService();
