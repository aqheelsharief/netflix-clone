import mongoose from "mongoose";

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
      enum: ["user", "admin"],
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
  },
  {
    timestamps: true,
  },
);

export default mongoose.model("User", userSchema);
