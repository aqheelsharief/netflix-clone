// Must be the FIRST import: ES module imports are hoisted, so loading .env
// later in this file would be too late for the modules imported below.
import "dotenv/config";
import app from "./app.js";
import connectDb from "../config/db.js";
import { env, validateEnv } from "../config/env.js";
import { verifyMailTransport } from "../utils/mailer.js";
import { startRetryWorker, stopRetryWorker } from "../services/emailService.js";

// Fails loudly (exit 1) on missing/invalid secrets, before anything else starts.
validateEnv();

const startServer = async () => {
  try {
    await connectDb();
    const server = app.listen(env.PORT, () => {
      console.log(`Server running on port ${env.PORT}`);
    });

    // Mail problems must never stop the API: warn, retry in the background.
    verifyMailTransport().catch((error) => console.warn(`[mail] verify failed: ${error.message}`));
    startRetryWorker();

    const shutdown = (signal) => {
      console.log(`${signal} received, shutting down`);
      stopRetryWorker();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    };
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error("Server error:", error.message);
    process.exit(1);
  }
};

startServer();
