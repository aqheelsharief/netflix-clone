import { env } from "../config/env.js";

// One place that turns a User document into effective alert settings.
export const getAlertSettings = (user) => ({
  alertOnNewDevice: user?.alertSettings?.alertOnNewDevice ?? true,
  alertOnUnusualLocation: user?.alertSettings?.alertOnUnusualLocation ?? true,
  alertOnFailures: user?.alertSettings?.alertOnFailures ?? true,
  threshold: user?.alertSettings?.threshold ?? env.ALERT_DEFAULT_THRESHOLD,
});
