import express from "express";
import validate from "../../middleware/validate.js";
import * as s from "../../validators/admin.schema.js";

export const auditRoutes = ({ c, L, can }) => {
  const router = express.Router();
  router.get("/", can("audit:read"), validate(s.audit.list, "query"), c.listAudit);
  router.get("/actions", can("audit:read"), c.listAuditActions);
  router.get("/export.csv", can("audit:export"), L.exports, validate(s.audit.export, "query"), c.exportAudit);
  return router;
};
