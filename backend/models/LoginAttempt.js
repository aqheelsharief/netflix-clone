import mongoose from "mongoose";
import { ATTEMPT_REASONS, LOGIN_ATTEMPT_TTL_DAYS } from "../config/constants.js";

// Every login try, good or bad. Doubles as the login history that
// assessLogin() compares against (sessions get purged/revoked, history must not).
const loginAttemptSchema = new mongoose.Schema({
  email: { type: String, required: true }, // normalized, always set
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // null: no such account
  ip: { type: String, default: "" }, // raw, server-side only
  ipPrefix: { type: String, default: "" },
  success: { type: Boolean, required: true },
  reason: { type: String, enum: [...ATTEMPT_REASONS, null], default: null },

  fingerprint: { type: String, default: "" },
  country: { type: String, default: null },
  deviceLabel: { type: String, default: "" },
  location: { type: String, default: "" },
  ipMasked: { type: String, default: "" },
  userAgent: { type: String, default: "", maxlength: 300 },

  suspicious: { type: Boolean, default: false },
  score: { type: Number, default: 0 },
  reasons: { type: [String], default: [] },

  at: { type: Date, default: Date.now },
});

loginAttemptSchema.index({ email: 1, ip: 1, at: -1 });
loginAttemptSchema.index({ email: 1, success: 1, at: -1 });
loginAttemptSchema.index({ user: 1, success: 1, at: -1 });
loginAttemptSchema.index({ at: 1 }, { expireAfterSeconds: LOGIN_ATTEMPT_TTL_DAYS * 86400 });

export default mongoose.model("LoginAttempt", loginAttemptSchema);
