// Read only. There is no way to create, change or delete an audit row through the API.
import { auditService } from "../../services/auditService.js";
import { AUDIT_ACTIONS } from "../../config/constants.js";
import { items } from "./respond.js";

export const createAuditController = ({ auditLog = auditService } = {}) => ({
  async listAudit(req, res) {
    res.json(await auditLog.list(req.query));
  },
  listAuditActions(req, res) {
    items(res, [...AUDIT_ACTIONS]);
  },
});
