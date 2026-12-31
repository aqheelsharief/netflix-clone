// Writes ONE audit row after a successful response. For routes whose controller has no service that audits
// (movie and series CRUD, sensitive reads). Routes backed by admin services must NOT use it: they audit themselves.
import mongoose from "mongoose";
import { auditService, actorFrom } from "../services/auditService.js";

// Never let mongoose buffer an audit write while disconnected: the request is long gone by then.
const whenConnected = (method) => (row) => {
  if (mongoose.connection.readyState === 1) return auditService[method](row);
  console.error("[audit] audit_write_failed: database not connected");
  return Promise.resolve(false);
};
export const liveAudit = Object.freeze({ record: whenConnected("record"), recordDenied: whenConnected("recordDenied") });

/*
  action:   "movie.delete", or (req) => string
  describe: (req, res) => { targetType, targetId, targetLabel, summary, meta }. res.locals.auditBody holds the JSON sent.
*/
export const auditOnSuccess = (action, describe = () => ({}), { audit = liveAudit } = {}) => (req, res, next) => {
  const actor = actorFrom(req);
  const send = res.json.bind(res);
  res.json = (body) => {
    res.locals.auditBody = body;
    return send(body);
  };
  res.once("finish", () => {
    if (res.statusCode >= 400) return;
    try {
      const name = typeof action === "function" ? action(req) : action;
      Promise.resolve(audit.record({ actor, action: name, ...describe(req, res) })).catch((error) =>
        console.error(`[audit] audit_write_failed: ${error.message}`));
    } catch (error) {
      console.error(`[audit] audit_write_failed: ${error.message}`); // the response is already sent
    }
  });
  next();
};

export default auditOnSuccess;
