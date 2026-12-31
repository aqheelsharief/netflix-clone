// Services behind these routes write their own audit rows. Only the three sensitive reads use `log`.
import express from "express";
import validate from "../../middleware/validate.js";
import validateObjectId from "../../middleware/validateObjectId.js";
import * as s from "../../validators/admin.schema.js";

const about = (req, res) => ({ targetType: "user", targetId: req.params.id, targetLabel: res.locals.auditTarget });
const id = validateObjectId("id");

export const userRoutes = ({ c, L, can, log }) => {
  const router = express.Router();
  router.get("/", can("users:read"), validate(s.users.list, "query"), c.listUsers);
  router.get("/export.csv", can("exports:run"), L.exports, validate(s.users.export, "query"), c.exportUsers);
  router.post("/bulk", can("users:write"), L.write, validate(s.userBulk), c.bulkUsers);
  router.get("/:id", can("users:read"), id, log("user.view", about), c.getUser);
  router.patch("/:id/active", can("users:write"), L.write, id, validate(s.userActive), c.setUserActive);
  router.post("/:id/logout", can("sessions:revoke"), L.write, id, c.forceLogoutUser);
  router.patch("/:id/role", can("users:role"), L.stepUp, L.write, id, validate(s.userRole), c.changeUserRole);
  router.patch("/:id/note", can("users:write"), L.write, id, validate(s.userNote), c.setUserNote);
  router.get("/:id/sessions", can("sessions:read"), id, log("user.sessions.view", about), c.listUserSessions);
  router.delete("/:id/sessions/:sessionRef", can("sessions:revoke"), L.write, validateObjectId("id", "sessionRef"), c.revokeUserSession);
  router.get("/:id/profiles", can("users:read"), id, c.listUserProfiles);
  router.get("/:id/billing", can("billing:read"), id, log("user.billing.view", about), c.getUserBilling);
  return router;
};

export const profileRoutes = ({ c, L, can }) => {
  const router = express.Router();
  router.patch("/profiles/:id", can("profiles:write"), L.write, id, validate(s.profileUpdate), c.updateProfile);
  router.patch("/profiles/:id/active", can("profiles:write"), L.write, id, validate(s.activeToggle), c.setProfileActive);
  router.get("/login-activity", can("users:read"), validate(s.loginActivity, "query"), c.listLoginActivity);
  return router;
};
