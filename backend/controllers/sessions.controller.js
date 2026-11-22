import mongoose from "mongoose";
import Session from "../models/Session.js";
import HttpError from "../utils/HttpError.js";
import {
  getActiveSessions,
  getRecentActivity,
  revokeAllForUser,
  revokeSession,
} from "../services/sessionService.js";

export const listSessions = async (req, res) => {
  const sessions = await getActiveSessions(req.user._id, req.session._id);
  res.status(200).json({ success: true, sessions });
};

export const listActivity = async (req, res) => {
  const activity = await getRecentActivity(req.user._id, req.session._id);
  res.status(200).json({ success: true, activity });
};

export const deleteSession = async (req, res) => {
  const { id } = req.params;
  const notFound = () => new HttpError(404, "Session not found", "NOT_FOUND");

  if (!mongoose.isValidObjectId(id)) {
    throw new HttpError(400, "Invalid session id", "VALIDATION_ERROR");
  }

  // Own, still-active sessions only. Wrong owner, already revoked and
  // never-existed all look identical (404), so nothing leaks.
  const session = await Session.findOne({ _id: id, user: req.user._id, revokedAt: null }).select("_id");
  if (!session) throw notFound();

  await revokeSession(session._id, "revoked_by_user");

  res.status(200).json({
    success: true,
    message: "Session ended",
    wasCurrent: String(session._id) === String(req.session._id),
  });
};

export const revokeOthers = async (req, res) => {
  const revokedCount = await revokeAllForUser(req.user._id, {
    exceptSessionId: req.session._id,
    reason: "revoked_others",
  });
  res.status(200).json({ success: true, message: "Signed out of all other devices", revokedCount });
};
