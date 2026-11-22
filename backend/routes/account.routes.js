import express from "express";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import {
  getSecuritySettings,
  updateSecuritySettings,
  securitySettingsSchema,
} from "../controllers/security.controller.js";

const router = express.Router();

router.use(protect);

router.get("/security-settings", getSecuritySettings);
router.put("/security-settings", validate(securitySettingsSchema), updateSecuritySettings);

export default router;
