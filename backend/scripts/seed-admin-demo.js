// Fake data with known totals, so dashboard numbers can be checked. Never runs in production.
//
//   npm run seed:admin-demo             (re)creates it and prints the expected numbers
//   npm run seed:admin-demo -- --remove deletes only the demo rows
import "dotenv/config";
import crypto from "node:crypto";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import User from "../models/User.js";
import Profile from "../models/Profile.js";
import Movie from "../models/Movie.js";
import ViewEvent from "../models/ViewEvent.js";
import Watchlist from "../models/Watchlist.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import Session from "../models/Session.js";
import LoginAttempt from "../models/LoginAttempt.js";
import Subscription from "../models/Subscription.js";
import Payment from "../models/Payment.js";
import { env } from "../config/env.js";

const EMAIL = /^demo-(\d+|user|support|admin|super)@demo\.local$/;
const ROLE_ACCOUNTS = [["user", "user"], ["support", "support"], ["admin", "admin"], ["super", "superadmin"]];
const TITLE = /^\[admin-demo\]/;
const DAY = 86400000;
const PLANS = [["basic", 14900], ["standard", 29900], ["premium", 49900]];

const remove = async () => {
  const users = (await User.find({ email: EMAIL }).select("_id").lean()).map((u) => u._id);
  const movies = (await Movie.find({ title: TITLE }).select("_id").lean()).map((m) => m._id);
  const profiles = (await Profile.find({ user: { $in: users } }).select("_id").lean()).map((p) => p._id);
  await Promise.all([
    ViewEvent.deleteMany({ user: { $in: users } }),
    Watchlist.deleteMany({ profile: { $in: profiles } }),
    PlaybackProgress.deleteMany({ profile: { $in: profiles } }),
    Session.deleteMany({ user: { $in: users } }),
    LoginAttempt.deleteMany({ email: EMAIL }),
    Subscription.deleteMany({ userId: { $in: users } }),
    Payment.deleteMany({ userId: { $in: users } }),
  ]);
  await Profile.deleteMany({ _id: { $in: profiles } });
  await User.deleteMany({ _id: { $in: users } });
  await Movie.deleteMany({ _id: { $in: movies } });
  console.log(`Removed ${users.length} demo users and ${movies.length} demo movies.`);
};

const seed = async () => {
  await remove();
  const now = Date.now();
  const password = await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10); // nobody can log in as these
  const users = await User.create([1, 2, 3, 4, 5].map((n) => ({ name: `Demo User ${n}`, email: `demo-${n}@demo.local`, password })));
  // One account per role for scripts/smoke-admin.js. Only with a password you chose; none is built in.
  const demoPassword = process.env.DEMO_PASSWORD;
  if (demoPassword) {
    if (demoPassword.length < 12) throw new Error("DEMO_PASSWORD must be at least 12 characters");
    const hash = await bcrypt.hash(demoPassword, 10);
    await User.create(ROLE_ACCOUNTS.map(([name, role]) => ({ name: `Demo ${name}`, email: `demo-${name}@demo.local`, password: hash, role })));
  }
  const profiles = await Profile.create(users.map((u) => ({ user: u._id, name: "Demo" })));
  const movies = await Movie.create(["A", "B"].map((letter) => ({
    title: `[admin-demo] Movie ${letter}`, description: "Demo data", backdrop: "https://picsum.photos/seed/b/1280/720",
    poster: "https://picsum.photos/seed/p/400/600", year: 2026, rating: "U", duration: "1h 40m",
    videoUrl: "/uploads/videos/admin-demo-missing.mp4", isPublished: false,
  })));

  const views = [];
  for (const [movie, count] of [[movies[0], 120], [movies[1], 80]]) {
    for (let i = 0; i < count; i += 1) {
      const k = i % users.length;
      // 1..25 days ago: safely inside the 30 day window.
      views.push({ user: users[k]._id, profile: profiles[k]._id, contentType: "movie", contentId: movie._id, at: new Date(now - ((i % 25) + 1) * DAY) });
    }
    await Movie.updateOne({ _id: movie._id }, { $set: { views: count } });
  }
  await ViewEvent.insertMany(views);

  await Watchlist.create(profiles.flatMap((p, i) => movies.map((m) => ({ profile: p._id, movie: m._id, addedAt: new Date(now - (i + 1) * DAY) }))));

  await Session.insertMany(users.slice(0, 3).map((u) => ({
    user: u._id, sid: crypto.randomUUID(), deviceLabel: "Demo browser", lastActiveAt: new Date(now),
    expiresAt: new Date(now + DAY), purgeAt: new Date(now + 31 * DAY),
  })));

  await LoginAttempt.insertMany(Array.from({ length: 26 }, (_, i) => ({
    email: users[i % 5].email, user: users[i % 5]._id, success: i < 20, reason: i < 20 ? null : "bad_password",
    at: new Date(now - ((i % 10) + 1) * DAY),
  })));

  // One live subscription and one captured payment for three users, plus two failed payments.
  for (let i = 0; i < PLANS.length; i += 1) {
    const [planCode, price] = PLANS[i];
    const sub = await Subscription.create({
      userId: users[i]._id, planCode, priceSnapshotPaise: price, status: "active", isLive: true, provider: "simulated",
      currentPeriodStart: new Date(now - 2 * DAY), currentPeriodEnd: new Date(now + 28 * DAY),
    });
    const base = { userId: users[i]._id, subscriptionId: sub._id, kind: "initial", planCode, amountPaise: price, provider: "simulated" };
    await Payment.create({ ...base, status: "captured", capturedAt: new Date(now - 2 * DAY) });
    if (i < 2) await Payment.create({ ...base, status: "failed" });
  }

  console.log(`
Demo data created (day zone: ${env.ANALYTICS_TZ}). The demo rows ADD to whatever is already there.
  New users                    ${demoPassword ? "9   (5 viewers + 4 role accounts)" : "5   (set DEMO_PASSWORD to also get the role accounts)"}
  Views in the last 30 days    200   ([admin-demo] Movie A 120, Movie B 80)
  Active users (viewers)       5
  Watchlist adds               10
  Active-now sessions          3     (for 15 minutes after seeding)
  Logins                       20 success, 6 failed
  Live subscriptions           1 basic, 1 standard, 1 premium
  Revenue                      94700 paise (Rs 947)
  Failed payments              2
`);
};

try {
  if (env.isProduction) throw new Error("Refusing to run with NODE_ENV=production");
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
  await mongoose.connect(process.env.MONGO_URI);
  if (process.argv.includes("--remove")) await remove();
  else await seed();
} catch (error) {
  console.error("seed-admin-demo failed:", error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
