import express from "express";
import protect from "../middleware/auth.middleware.js";
import validate from "../middleware/validate.js";
import {
  loginLimiter,
  registerLimiter,
  securityLimiter,
} from "../middleware/rateLimit.middleware.js";
import {
  register,
  login,
  getMe,
  logout,
  logoutAll,
  changePassword,
  changePasswordSchema,
  resetPassword,
  resetPasswordSchema,
} from "../controllers/auth.controller.js";

const router = express.Router();

router.post("/register", registerLimiter, register);
router.post("/login", loginLimiter, login);
router.post("/reset-password", securityLimiter, validate(resetPasswordSchema), resetPassword);

router.get("/me", protect, getMe);
router.post("/logout", protect, logout);
router.post("/logout-all", protect, logoutAll);
router.post("/change-password", protect, validate(changePasswordSchema), changePassword);

export default router;
