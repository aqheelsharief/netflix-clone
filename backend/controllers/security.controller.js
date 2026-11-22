import { z } from "zod";
import User from "../models/User.js";
import { getAlertSettings } from "../utils/alertSettings.js";
import { consumeSecurityToken } from "../utils/securityToken.js";
import { revokeAllForUser } from "../services/sessionService.js";
import { queueEmail } from "../services/emailService.js";
import { sendResetLink } from "./auth.controller.js";

export const getSecuritySettings = async (req, res) => {
  res.status(200).json({ success: true, settings: getAlertSettings(req.user) });
};

export const securitySettingsSchema = z
  .object({
    alertOnNewDevice: z.boolean({ error: "alertOnNewDevice must be true or false" }),
    alertOnUnusualLocation: z.boolean({ error: "alertOnUnusualLocation must be true or false" }),
    alertOnFailures: z.boolean({ error: "alertOnFailures must be true or false" }),
    threshold: z
      .number({ error: "threshold must be a number" })
      .int("threshold must be a whole number")
      .min(10, "threshold must be between 10 and 100")
      .max(100, "threshold must be between 10 and 100"),
  })
  .strict();

export const updateSecuritySettings = async (req, res) => {
  // $set on explicit paths only: nothing the client sends can touch other fields.
  const { alertOnNewDevice, alertOnUnusualLocation, alertOnFailures, threshold } = req.body;
  const user = await User.findByIdAndUpdate(
    req.user._id,
    {
      $set: {
        "alertSettings.alertOnNewDevice": alertOnNewDevice,
        "alertSettings.alertOnUnusualLocation": alertOnUnusualLocation,
        "alertSettings.alertOnFailures": alertOnFailures,
        "alertSettings.threshold": threshold,
      },
    },
    { new: true },
  );
  res.status(200).json({ success: true, message: "Alert settings saved", settings: getAlertSettings(user) });
};

export const revokeSchema = z
  .object({ token: z.string({ error: "This link is invalid" }).min(10, "This link is invalid").max(2000) })
  .strict();

// PUBLIC (the signed, single-use token is the authorization). The email link opens a
// frontend page that POSTs here, because a GET that changes state would be consumed by
// mail scanners / link previews. The response never says whose account it was.
export const revokeFromLink = async (req, res) => {
  const now = new Date();
  const { userId, jti } = await consumeSecurityToken(req.body.token, "revoke", { now });

  const user = await User.findById(userId);
  if (user) {
    // Log out everywhere (this includes the suspicious session) and demand a new password.
    await revokeAllForUser(user._id, { reason: "security_link", now });
    await User.updateOne({ _id: user._id }, { $set: { forcePasswordReset: true } });

    sendResetLink(user, "reset").catch((error) =>
      console.warn(`[security] reset link email failed: ${error.message}`),
    );
    queueEmail({
      to: user.email,
      template: "securityLinkUsed",
      data: { name: user.name, at: now.toISOString() },
      dedupeKey: `securitylink:${jti}`,
    });
  }

  res.status(200).json({
    success: true,
    message: "Your account has been secured. Check your email to set a new password.",
  });
};
