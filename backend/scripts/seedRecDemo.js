// Demo data for Task 1 (recommendations).   npm run seed:rec            create what is missing
//                                           npm run seed:rec -- --reset remove ONLY what this script created
//
// Idempotent: movies are found by fixed title (+ the "Demo Seed" director marker), the demo user by fixed
// email, profiles by name. Running it twice leaves the same counts. Refuses to run in production.
// All titles are invented; posters/backdrops are generated SVG placeholders (no copyrighted images).
import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import User from "../models/User.js";
import Profile from "../models/Profile.js";
import Movie from "../models/Movie.js";
import Watchlist from "../models/Watchlist.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import Feedback from "../models/Feedback.js";
import ViewEvent from "../models/ViewEvent.js";
import { VIDEO_DIR, videoUrlFor } from "../config/paths.js";

if (process.env.NODE_ENV === "production") {
  console.error("seed:rec refuses to run when NODE_ENV=production.");
  process.exit(1);
}

const MARKER = "Demo Seed"; // stored in Movie.director so reset never touches real movies
const DEMO_EMAIL = "rec-demo@example.com";
const DAY = 24 * 60 * 60 * 1000;
const reset = process.argv.includes("--reset");

// [title, genres, language, maturityRating, views, cast]
const CATALOG = [
  ["Orbit Zero", ["Sci-Fi", "Thriller"], "English", "13+", 9800, ["Mara Voss", "Kei Tanaka"]],
  ["The Quiet Signal", ["Sci-Fi", "Drama"], "English", "13+", 8700, ["Mara Voss", "Idris Cole"]],
  ["Starfall Protocol", ["Sci-Fi", "Action"], "English", "16+", 8200, ["Kei Tanaka", "Jon Hale"]],
  ["Lunar Debt", ["Sci-Fi", "Crime"], "English", "16+", 6100, ["Idris Cole", "Rhea Das"]],
  ["Glass Horizon", ["Sci-Fi", "Mystery"], "English", "13+", 5400, ["Mara Voss", "Jon Hale"]],
  ["Ion Garden", ["Sci-Fi", "Family"], "English", "7+", 3900, ["Pia Nord", "Kei Tanaka"]],
  ["Deep Relay", ["Sci-Fi", "Thriller"], "English", "16+", 3600, ["Rhea Das", "Jon Hale"]],
  ["Nova Drift", ["Sci-Fi", "Adventure"], "English", "13+", 3100, ["Pia Nord", "Idris Cole"]],
  ["Last Train to Marigold", ["Drama", "Romance"], "English", "13+", 7300, ["Ana Silva", "Tom Reyes"]],
  ["Paper Lanterns", ["Drama", "Family"], "English", "7+", 4800, ["Ana Silva", "Pia Nord"]],
  ["The Long Winter Table", ["Drama"], "English", "13+", 2600, ["Tom Reyes", "Ana Silva"]],
  ["Midnight Ledger", ["Crime", "Thriller"], "English", "18+", 9100, ["Rhea Das", "Tom Reyes"]],
  ["Red Harbor", ["Crime", "Action"], "English", "18+", 7900, ["Jon Hale", "Rhea Das"]],
  ["Knife Season", ["Crime", "Drama"], "English", "16+", 4300, ["Tom Reyes", "Idris Cole"]],
  ["Laugh Track", ["Comedy"], "English", "13+", 6900, ["Dev Malhotra", "Ana Silva"]],
  ["Plus One Problems", ["Comedy", "Romance"], "English", "13+", 5200, ["Dev Malhotra", "Pia Nord"]],
  ["Uncle Pigeon", ["Comedy", "Family"], "English", "All", 4100, ["Dev Malhotra", "Pia Nord"]],
  ["Bubble Bay", ["Animation", "Family"], "English", "All", 8800, ["Pia Nord", "Dev Malhotra"]],
  ["Captain Marmalade", ["Animation", "Adventure"], "English", "All", 7600, ["Pia Nord", "Kei Tanaka"]],
  ["Tiny Dragons of Tuesday", ["Animation", "Fantasy"], "English", "7+", 6300, ["Pia Nord", "Ana Silva"]],
  ["The Cloud Bakers", ["Animation", "Comedy"], "English", "All", 3300, ["Dev Malhotra", "Pia Nord"]],
  ["Hollow Pines", ["Horror", "Mystery"], "English", "18+", 5800, ["Rhea Das", "Jon Hale"]],
  ["Whisper Lane", ["Horror", "Thriller"], "English", "16+", 3400, ["Ana Silva", "Rhea Das"]],
  ["Dil Ka Safar", ["Drama", "Romance"], "Hindi", "13+", 8100, ["Aarav Mehta", "Naina Kapoor"]],
  ["Chai & Chaos", ["Comedy", "Family"], "Hindi", "7+", 6600, ["Aarav Mehta", "Dev Malhotra"]],
  ["Zameen Ke Neeche", ["Action", "Thriller"], "Hindi", "16+", 5000, ["Naina Kapoor", "Jon Hale"]],
  ["Aakhri Station", ["Drama", "Crime"], "Hindi", "16+", 2900, ["Aarav Mehta", "Tom Reyes"]],
  ["Maya Nagari", ["Sci-Fi", "Fantasy"], "Telugu", "13+", 7000, ["Naina Kapoor", "Kei Tanaka"]],
  ["Veera Kota", ["Action", "Drama"], "Telugu", "16+", 6000, ["Jon Hale", "Naina Kapoor"]],
  ["Pillala Pandaga", ["Family", "Comedy"], "Telugu", "All", 3700, ["Dev Malhotra", "Naina Kapoor"]],
];
const NEW_RELEASES = new Set(["Nova Drift", "Whisper Lane", "Maya Nagari"]);
const TOP10 = new Set(["Orbit Zero", "Midnight Ledger", "Bubble Bay", "Dil Ka Safar"]);

const placeholder = (title, hue, w, h) => {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><rect width='100%' height='100%' fill='hsl(${hue},45%,28%)'/>` +
    `<text x='50%' y='50%' fill='white' font-family='sans-serif' font-size='${Math.round(w / 14)}' text-anchor='middle'>${title.replace(/[<>&']/g, "")}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

// Reuse a demo clip when one exists in uploads/videos; otherwise the path is only a placeholder
// (the movie lists and recommends fine, but Play would 404 until a real file is uploaded).
const demoClip = () => {
  try {
    return fs.readdirSync(VIDEO_DIR).find((f) => /\.(mp4|webm|mov)$/i.test(f)) ?? null;
  } catch {
    return null;
  }
};

await mongoose.connect(process.env.MONGO_URI);

try {
  if (reset) {
    const movies = await Movie.find({ title: { $in: CATALOG.map((row) => row[0]) }, director: MARKER }).select("_id");
    const movieIds = movies.map((m) => m._id);
    const user = await User.findOne({ email: DEMO_EMAIL });
    const profileIds = user ? (await Profile.find({ user: user._id }).select("_id")).map((p) => p._id) : [];
    const out = {
      feedback: (await Feedback.deleteMany({ $or: [{ profile: { $in: profileIds } }, { contentId: { $in: movieIds } }] })).deletedCount,
      progress: (await PlaybackProgress.deleteMany({ $or: [{ profile: { $in: profileIds } }, { contentId: { $in: movieIds } }] })).deletedCount,
      watchlist: (await Watchlist.deleteMany({ $or: [{ profile: { $in: profileIds } }, { movie: { $in: movieIds } }] })).deletedCount,
      views: (await ViewEvent.deleteMany({ contentType: "movie", contentId: { $in: movieIds } })).deletedCount,
      profiles: (await Profile.deleteMany({ _id: { $in: profileIds } })).deletedCount,
      user: user ? (await User.deleteOne({ _id: user._id })).deletedCount : 0,
      movies: (await Movie.deleteMany({ _id: { $in: movieIds } })).deletedCount,
    };
    console.log("Removed demo data:", out);
  } else {
    const clip = demoClip();
    const idByTitle = new Map();
    let createdMovies = 0;
    for (const [index, [title, genres, language, maturityRating, views, cast]] of CATALOG.entries()) {
      let movie = await Movie.findOne({ title, director: MARKER });
      if (!movie) {
        movie = await Movie.create({
          title,
          description: `${title}: a ${genres.join(" / ").toLowerCase()} story (demo data).`,
          longDescription: `${title} is invented demo content for testing recommendations.`,
          backdrop: placeholder(title, (index * 37) % 360, 1280, 720),
          poster: placeholder(title, (index * 37) % 360, 400, 600),
          year: 2015 + (index % 11),
          rating: maturityRating === "All" ? "TV-G" : maturityRating === "7+" ? "TV-Y7" : maturityRating === "13+" ? "TV-14" : "TV-MA",
          duration: `${1 + (index % 2)}h ${10 + ((index * 7) % 50)}m`,
          genres,
          cast,
          match: index % 3 === 0 ? 60 + ((index * 5) % 40) : 0,
          isNewRelease: NEW_RELEASES.has(title),
          isTop10: TOP10.has(title),
          videoUrl: clip ? videoUrlFor(clip) : videoUrlFor("demo-placeholder.mp4"),
          director: MARKER,
          language,
          maturityRating,
          views,
        });
        createdMovies++;
      }
      idByTitle.set(title, movie._id);
    }

    // ---- demo user + 3 profiles ----
    let user = await User.findOne({ email: DEMO_EMAIL });
    let password = null;
    if (!user) {
      password = `Demo-${crypto.randomBytes(6).toString("base64url")}9!`;
      user = await User.create({ name: "Rec Demo", email: DEMO_EMAIL, password: await bcrypt.hash(password, 12) });
    }
    const ensureProfile = async (name, fields) =>
      (await Profile.findOne({ user: user._id, name })) ?? Profile.create({ user: user._id, name, ...fields });
    const adult = await ensureProfile("Demo Adult", { maturityLevel: "All", language: "English" });
    await ensureProfile("Demo New", { maturityLevel: "All", language: "English" });
    await ensureProfile("Demo Kids", { isKids: true, maturityLevel: "7+", language: "English" });

    // ---- history for "Demo Adult" (all upserts, so a second run changes nothing) ----
    const id = (title) => idByTitle.get(title);
    const daysAgo = (n) => new Date(Date.now() - n * DAY);
    const progress = (title, percent, ago) => {
      const durationSec = 6000;
      const positionSec = Math.round((durationSec * percent) / 100);
      const completed = percent >= 95;
      return PlaybackProgress.updateOne(
        { profile: adult._id, contentType: "movie", contentId: id(title) },
        {
          $setOnInsert: {
            user: user._id, profile: adult._id, contentType: "movie", contentId: id(title),
            positionSec, durationSec, percent, completed, completedAt: completed ? daysAgo(ago) : null,
            hidden: false, lastPlayedAt: daysAgo(ago), clientUpdatedAt: daysAgo(ago),
          },
        },
        { upsert: true },
      );
    };
    const feedback = (title, fields) =>
      Feedback.updateOne(
        { profile: adult._id, contentType: "movie", contentId: id(title) },
        { $setOnInsert: { user: user._id, ...fields } },
        { upsert: true },
      );

    await Promise.all([
      // 4 completed (a Sci-Fi lover, so "Because you watched" has material)
      progress("Orbit Zero", 100, 3), progress("The Quiet Signal", 100, 12),
      progress("Starfall Protocol", 100, 25), progress("Last Train to Marigold", 100, 50),
      // 2 in progress
      progress("Lunar Debt", 45, 5), progress("Laugh Track", 20, 40),
      // 5 on the watchlist
      ...["Glass Horizon", "Dil Ka Safar", "Midnight Ledger", "Bubble Bay", "Maya Nagari"].map((title) =>
        Watchlist.updateOne({ profile: adult._id, movie: id(title) }, { $setOnInsert: { profile: adult._id, movie: id(title), addedAt: daysAgo(8) } }, { upsert: true })),
      // 2 more_like_this, 2 not_interested, 1 already_watched
      feedback("Nova Drift", { sentiment: "more_like_this", sentimentAt: daysAgo(2) }),
      feedback("Deep Relay", { sentiment: "more_like_this", sentimentAt: daysAgo(20) }),
      feedback("Hollow Pines", { sentiment: "not_interested", sentimentAt: daysAgo(6) }),
      feedback("Whisper Lane", { sentiment: "not_interested", sentimentAt: daysAgo(15) }),
      feedback("Red Harbor", { watched: true, watchedAt: daysAgo(30) }),
    ]);

    console.log(`Movies: ${createdMovies} created, ${CATALOG.length - createdMovies} already there.`);
    if (password) {
      console.log(`Demo login (shown once):\n  email:    ${DEMO_EMAIL}\n  password: ${password}`);
    } else {
      console.log(`Demo user ${DEMO_EMAIL} already exists (password unchanged).`);
    }
    if (!clip) console.log("No clip found in uploads/videos: Play will 404 until a real file is uploaded. Recommendations work regardless.");
    console.log("Profiles: Demo Adult (history), Demo New (cold start), Demo Kids (7+ only).");
    console.log("Counts:", {
      movies: await Movie.countDocuments({ director: MARKER }),
      progress: await PlaybackProgress.countDocuments({ profile: adult._id }),
      watchlist: await Watchlist.countDocuments({ profile: adult._id }),
      feedback: await Feedback.countDocuments({ profile: adult._id }),
    });
  }
} finally {
  await mongoose.disconnect();
}
