// Users, their sessions, profiles and billing tab. Rules live in the services; errors pass through.
import { adminUserService } from "../../services/adminUserService.js";
import { adminSessionService } from "../../services/adminSessionService.js";
import { adminProfileService } from "../../services/adminProfileService.js";
import { adminBillingService } from "../../services/adminBillingService.js";
import { adminContentService } from "../../services/adminContentService.js";
import { actorOf, item, items } from "./respond.js";

export const createUserController = ({
  users = adminUserService, sessions = adminSessionService, profiles = adminProfileService,
  billing = adminBillingService, content = adminContentService,
} = {}) => ({
  async listUsers(req, res) {
    res.json(await users.list(req.query));
  },
  async getUser(req, res) {
    const user = await users.get(req.params.id);
    res.locals.auditTarget = user.email;
    item(res, user);
  },
  async setUserActive(req, res) {
    const { isActive, reason } = req.body;
    const user = await users.setActive(actorOf(req), req.params.id, isActive, reason);
    item(res, user, { message: isActive ? "Account reactivated" : "Account deactivated" });
  },
  async forceLogoutUser(req, res) {
    const { count } = await sessions.forceLogout(actorOf(req), req.params.id);
    res.json({ success: true, message: "Signed out everywhere", revoked: count });
  },
  async changeUserRole(req, res) {
    const { role, password } = req.body;
    item(res, await users.changeRole(actorOf(req), req.params.id, role, password), { message: "Role updated" });
  },
  async setUserNote(req, res) {
    await users.setNote(actorOf(req), req.params.id, req.body.note);
    res.json({ success: true, message: "Note saved" });
  },
  async bulkUsers(req, res) {
    const { action, ids } = req.body;
    res.json({ success: true, ...(await content.bulk(actorOf(req), { type: "user", action, ids })) });
  },
  async listUserSessions(req, res) {
    items(res, await sessions.listForUser(req.params.id));
  },
  async revokeUserSession(req, res) {
    await sessions.revokeOne(actorOf(req), req.params.id, req.params.sessionRef);
    res.json({ success: true, message: "Session revoked" });
  },
  async listUserProfiles(req, res) {
    items(res, (await profiles.list({ user: req.params.id, limit: "100" })).items);
  },
  async updateProfile(req, res) {
    item(res, await profiles.update(actorOf(req), req.params.id, req.body), { message: "Profile updated" });
  },
  async setProfileActive(req, res) {
    item(res, await profiles.setActive(actorOf(req), req.params.id, req.body.isActive), { message: "Profile updated" });
  },
  async getUserBilling(req, res) {
    item(res, await billing.getUserBilling(req.params.id));
  },
  async listLoginActivity(req, res) {
    res.json(await sessions.recentLoginActivity(actorOf(req), req.query));
  },
});
