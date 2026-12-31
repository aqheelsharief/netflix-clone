import express from "express";
import cors from "cors";
import helmet from "helmet";
import adminRoutes from "../routes/admin/index.js";
import authRoutes from "../routes/auth.routes.js";
import sessionRoutes from "../routes/sessions.routes.js";
import securityRoutes from "../routes/security.routes.js";
import accountRoutes from "../routes/account.routes.js";
import profileRoutes from "../routes/profile.routes.js";
import movieRoutes from "../routes/movie.routes.js";
import watchlistRoutes from "../routes/watchlist.routes.js";
import recommendationRoutes from "../routes/recommendation.routes.js";
import feedbackRoutes from "../routes/feedback.routes.js";
import streamRoutes from "../routes/stream.routes.js";
import progressRoutes from "../routes/progress.routes.js";
import continueWatchingRoutes from "../routes/continueWatching.routes.js";
import viewsRoutes from "../routes/views.routes.js";
import seriesRoutes from "../routes/series.routes.js";
import seasonRoutes from "../routes/season.routes.js";
import episodeRoutes from "../routes/episode.routes.js";
import catalogChanged from "../middleware/catalogChanged.middleware.js";
import billingRoutes from "../routes/billingRoutes.js";
import createSimulateRouter from "../routes/billingSimulateRoutes.js";
import { simulateAllowed } from "../middleware/devOnly.js";
import { WEBHOOK_PATH, createWebhookMiddleware } from "../routes/billingWebhookRoute.js";
import { lazyHandleWebhook } from "../services/billing/container.js";
import { billingLimiters } from "../middleware/billingLimiters.js";
import { env } from "../config/env.js";
import { notFound, errorHandler } from "../middleware/error.middleware.js";

const app = express();

app.disable("x-powered-by");

// Never let a browser guess a different content type from the bytes.
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

// req.ip must be the real client IP (sessions, lockout, geo all depend on it).
// Default: off locally, 1 hop in production (Render/Heroku style). Override with TRUST_PROXY.
app.set("trust proxy", env.TRUST_PROXY);

// Razorpay webhook: needs the RAW bytes (signature), so it is mounted before cors() and express.json().
// Do not move this below the body parsers (tests/billing-http-public.test.js fails if you do).
app.post(WEBHOOK_PATH, ...createWebhookMiddleware({ handleWebhook: lazyHandleWebhook, limiter: billingLimiters.webhookFailures }));

// Security headers. "cross-origin": the frontend runs on another origin and must still load video and images.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

// CLIENT_URL can hold several origins separated by commas.
// If it is not set (local dev), any origin is allowed.
const allowedOrigins = (process.env.CLIENT_URL || "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins.length ? allowedOrigins : "*",
    // So fetch()-based tools/tests can read Range responses (a <video> tag does not need this).
    exposedHeaders: ["Content-Range", "Accept-Ranges", "Content-Length", "Content-Disposition"],
  }),
);

// Admin API: mounted BEFORE the global body parsers, so nothing is parsed until the caller is known to be staff.
app.use("/api/admin", adminRoutes);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

app.use("/api/auth", authRoutes);
app.use("/api/sessions", sessionRoutes);
app.use("/api/security", securityRoutes);
app.use("/api/account", accountRoutes);
app.use("/api/profiles", profileRoutes);
app.use("/api/movies", movieRoutes);
app.use("/api/watchlist", watchlistRoutes);
app.use("/api/recommendations", recommendationRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/stream", streamRoutes);
app.use("/api/progress", progressRoutes);
app.use("/api/continue-watching", continueWatchingRoutes);
app.use("/api/views", viewsRoutes);
app.use("/api/series", catalogChanged, seriesRoutes);
app.use("/api/seasons", catalogChanged, seasonRoutes);
app.use("/api/episodes", catalogChanged, episodeRoutes);
// Dev-only fake-gateway controls: not even mounted in production or in razorpay mode (devOnly is the second lock).
if (simulateAllowed()) app.use("/api/billing/simulate", createSimulateRouter());
app.use("/api/billing", billingRoutes);

// NOTE: there is deliberately NO public /uploads route any more. Videos are only reachable through
// /api/stream/:id with a signed, short-lived token (see controllers/stream.controller.js).

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Netflix backend is running",
  });
});

app.use(notFound);
app.use(errorHandler);

export default app;
