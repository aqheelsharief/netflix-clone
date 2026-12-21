// Must be the FIRST import: ES module imports are hoisted, so loading .env
// later in this file would be too late for the modules imported below.
import "dotenv/config";
import app from "./app.js";
import connectDb from "../config/db.js";
import { env, validateEnv } from "../config/env.js";
import { verifyMailTransport } from "../utils/mailer.js";
import { startRetryWorker, stopRetryWorker } from "../services/emailService.js";
import { getContainer } from "../services/billing/container.js";
import { startBillingJobs } from "../jobs/billingJobs.js";
import Watchlist from "../models/Watchlist.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";

// Fails loudly (exit 1) on missing/invalid secrets, before anything else starts.
validateEnv();

const startServer = async () => {
  try {
    // Index problems (e.g. the old watchlist index before `npm run migrate:task5`) are logged, never fatal.
    for (const Model of [Watchlist, PlaybackProgress, Series, Season, Episode]) {
      Model.on("index", (err) => err && console.error(`[index] ${Model.modelName}: ${err.message}`));
    }
    await connectDb();
    const server = app.listen(env.PORT, () => {
      console.log(`Server running on port ${env.PORT}`);
    });

    // Mail problems must never stop the API: warn, retry in the background.
    verifyMailTransport().catch((error) => console.warn(`[mail] verify failed: ${error.message}`));
    startRetryWorker();
    // Billing jobs assume ONE server instance. BILLING_SCHEDULER_INTERVAL_MS=0 disables them.
    const stopJobs = startBillingJobs(getContainer(), { logger: console });

    const shutdown = (signal) => {
      console.log(`${signal} received, shutting down`);
      setTimeout(() => process.exit(0), 5000).unref(); // hard stop even if a job hangs
      stopRetryWorker();
      Promise.all([new Promise((resolve) => server.close(resolve)), stopJobs()]).finally(() => process.exit(0));
    };
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error("Server error:", error.message);
    process.exit(1);
  }
};

startServer();
