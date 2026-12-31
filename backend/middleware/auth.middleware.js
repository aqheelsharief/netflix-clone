import jwt from "jsonwebtoken";
import User from "../models/User.js";
import Session from "../models/Session.js";
import HttpError from "../utils/HttpError.js";
import { env } from "../config/env.js";
import { touchSession } from "../services/sessionService.js";
import { can } from "../config/permissions.js";
import { noteDenied } from "./requirePermission.js";

const deny = (message, code, status = 401) => new HttpError(status, message, code);

// Order: signature/expiry -> sid present -> session exists, not revoked, not expired
// -> user exists, active, no forced password reset. Async errors reach the central
// error handler (Express 5), so a DB outage is a 500, never a fake "bad token".
const protect = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw deny("Not authorized, no token", "UNAUTHENTICATED");
  }

  const token = authHeader.split(" ")[1];
  if (!token) throw deny("Not authorized, token missing", "UNAUTHENTICATED");

  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      throw deny("Session expired, please log in again", "SESSION_EXPIRED");
    }
    throw deny("Not authorized, invalid token", "UNAUTHENTICATED");
  }

  // Tokens issued before sessions existed have no sid: force a fresh login (migration).
  if (!decoded.sid || !decoded.userId) {
    throw deny("Please log in again", "SESSION_REQUIRED");
  }

  const now = new Date();
  const session = await Session.findOne({ sid: decoded.sid, user: decoded.userId });
  if (!session || session.revokedAt) {
    throw deny("This session was signed out", "SESSION_REVOKED");
  }
  if (session.expiresAt <= now) {
    throw deny("Session expired, please log in again", "SESSION_EXPIRED");
  }

  const user = await User.findById(decoded.userId).select("-password");
  if (!user || !user.isActive) {
    throw deny("Not authorized, user not found", "UNAUTHENTICATED");
  }
  if (user.forcePasswordReset) {
    throw deny("Password reset required. Check your email.", "PASSWORD_RESET_REQUIRED", 403);
  }

  req.user = user;
  req.session = session;
  touchSession(session, now); // throttled + fire-and-forget
  next();
};

// Use AFTER protect:  router.post("/", protect, requireAdmin, handler)
export const requireAdmin = (req, res, next) => {
  if (!can(req.user?.role, "content:write")) {
    if (req.user) noteDenied(req, "content:write");
    return res.status(403).json({
      success: false,
      message: "Admin access required",
      code: "FORBIDDEN",
    });
  }
  next();
};

requireAdmin.permission = ["content:write"];

export default protect;
