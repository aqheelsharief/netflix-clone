import mongoose from "mongoose";
import { ROLE_LIST } from "../config/constants.js";

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [2, "Name must be at least 2 characters"],
      maxlength: [50, "Name cannot exceed 50 characters"],
    },

    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },

    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: [6, "Password must be at least 6 characters"],
      select: false,
    },

    role: {
      type: String,
      enum: ROLE_LIST,
      default: "user",
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    lastLoginAt: {
      type: Date,
      default: null,
    },

    // Suspicious-login alert preferences. `threshold` has no schema default on purpose:
    // when unset, ALERT_DEFAULT_THRESHOLD from the env applies (see utils/alertSettings.js).
    alertSettings: {
      alertOnNewDevice: { type: Boolean, default: true },
      alertOnUnusualLocation: { type: Boolean, default: true },
      alertOnFailures: { type: Boolean, default: true },
      threshold: { type: Number, min: 10, max: 100 },
    },

    // Set by the "This wasn't me" link: login is refused until the password is reset.
    forcePasswordReset: { type: Boolean, default: false },
    passwordChangedAt: { type: Date, default: null },

    // Admin dashboard (Task 6). The note is select:false so it can never ride along on a normal user response.
    deactivatedAt: { type: Date, default: null },
    deactivatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    adminNote: { type: String, maxlength: 500, default: "", select: false },
  },
  {
    timestamps: true,
  },
);

userSchema.index({ createdAt: -1 });
userSchema.index({ role: 1 });
userSchema.index({ isActive: 1 });

export default mongoose.model("User", userSchema);
