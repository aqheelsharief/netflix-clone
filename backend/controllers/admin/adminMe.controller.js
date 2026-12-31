import { ROLE_RANK, permissionsOf } from "../../config/permissions.js";
import { adminHealthService } from "../../services/adminHealthService.js";
import { item } from "./respond.js";

export const createMeController = ({ health = adminHealthService } = {}) => ({
  getAdminMe(req, res) {
    const { _id, name, email, role } = req.user;
    item(res, { id: String(_id), name, email, role, rank: ROLE_RANK[role], permissions: permissionsOf(role) });
  },
  async getAdminHealth(req, res) {
    item(res, await health.get());
  },
});
