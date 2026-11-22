import express from "express";
import cors from "cors";
import authRoutes from "../routes/auth.routes.js";
import sessionRoutes from "../routes/sessions.routes.js";
import securityRoutes from "../routes/security.routes.js";
import accountRoutes from "../routes/account.routes.js";
import profileRoutes from "../routes/profile.routes.js";
import movieRoutes from "../routes/movie.routes.js";
import watchlistRoutes from "../routes/watchlist.routes.js";
import recommendationRoutes from "../routes/recommendation.routes.js";
import { UPLOAD_ROOT } from "../config/paths.js";
import { env } from "../config/env.js";
import { notFound, errorHandler } from "../middleware/error.middleware.js";

const app = express();

app.disable("x-powered-by");

// req.ip must be the real client IP (sessions, lockout, geo all depend on it).
// Default: off locally, 1 hop in production (Render/Heroku style). Override with TRUST_PROXY.
app.set("trust proxy", env.TRUST_PROXY);

// CLIENT_URL can hold several origins separated by commas.
// If it is not set (local dev), any origin is allowed.
const allowedOrigins = (process.env.CLIENT_URL || "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins.length ? allowedOrigins : "*",
  }),
);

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

// express.static already supports HTTP Range requests (video seeking).
app.use(
  "/uploads",
  express.static(UPLOAD_ROOT, {
    setHeaders: (res) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  }),
);

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Netflix backend is running",
  });
});

app.use(notFound);
app.use(errorHandler);

export default app;
