// One-time (idempotent) database changes for Task 5 (TV series).
//
//   npm run migrate:task5 -- --dry-run     prints what it WOULD do, changes nothing
//   npm run migrate:task5                  does it; a second run reports "0 changes"
//
// Order on a real database: stop the server, back the database up, deploy the new code, run this, start the server.
//
//   1. Watchlist: drop the old NON-partial unique index profile_1_movie_1 (it would reject a profile's second series).
//   2. Create the indexes of Series, Season, Episode, Watchlist (new partial unique ones) and PlaybackProgress
//      (only the new { profile, series, lastPlayedAt } index; Task 2's indexes are untouched).
// There is no data backfill: old watchlist rows already have `movie`, old progress rows stay valid.
// Task 1's Feedback model is already polymorphic (unique on profile + contentType + contentId), so it needs nothing.
// We never call syncIndexes(): it would drop indexes somebody created by hand.
import "dotenv/config";
import mongoose from "mongoose";
import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import Watchlist from "../models/Watchlist.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import { planIndexChanges } from "../utils/indexPlan.js";

const dryRun = process.argv.includes("--dry-run");
let changes = 0;

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
  // This script decides when indexes are built: Mongoose must not build them (or create collections) on connect,
  // otherwise --dry-run would change the database.
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
  await mongoose.connect(process.env.MONGO_URI);

  // ---- 1. drop the old watchlist index ----
  const collection = Watchlist.collection;
  let existing = [];
  try {
    existing = await collection.indexes();
  } catch (error) {
    if (error.codeName !== "NamespaceNotFound" && error.code !== 26) throw error;
  }
  const plan = planIndexChanges(existing);
  if (!plan.drop.length) console.log("watchlist: old index not present or already partial ... skipped (already ok)");
  for (const name of plan.drop) {
    if (dryRun) {
      console.log(`[dry-run] watchlist: would drop index ${name}`);
    } else {
      try {
        await collection.dropIndex(name);
        console.log(`watchlist: dropped index ${name} ... done`);
      } catch (error) {
        if (error.codeName === "IndexNotFound" || error.code === 27) console.log(`watchlist: ${name} ... skipped (already ok)`);
        else throw error;
      }
    }
    changes += 1;
  }

  // ---- 2. create indexes ----
  for (const model of [Series, Season, Episode, Watchlist, PlaybackProgress]) {
    const name = model.collection.collectionName;
    let have = [];
    try {
      have = (await model.collection.indexes()).map((index) => index.name);
    } catch (error) {
      if (error.codeName !== "NamespaceNotFound" && error.code !== 26) throw error;
    }
    const wanted = model.schema.indexes().map(([, options]) => options?.name).filter(Boolean);
    const missingNamed = wanted.filter((indexName) => !have.includes(indexName));
    // Unnamed indexes (Mongo generates the name) are not compared here: createIndexes is a no-op when they exist.
    if (dryRun) {
      console.log(`[dry-run] ${name}: would ensure ${model.schema.indexes().length} indexes (${missingNamed.length} named ones missing)`);
      if (missingNamed.length) changes += missingNamed.length;
      continue;
    }
    await model.createIndexes();
    const after = (await model.collection.indexes()).map((index) => index.name);
    const created = after.filter((indexName) => !have.includes(indexName));
    changes += created.length;
    console.log(`${name}: ${created.length ? `created ${created.join(", ")} ... done` : "indexes ... skipped (already ok)"}`);
  }

  console.log(`\n${dryRun ? "[dry-run] " : ""}${changes} changes`);
};

try {
  await run();
} catch (error) {
  console.error("Migration failed:", error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
