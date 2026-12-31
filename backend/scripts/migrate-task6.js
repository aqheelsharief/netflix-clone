// Task 6 database changes. Idempotent.
//
//   npm run migrate:task6 -- --dry-run     prints what it WOULD do, changes nothing
//   npm run migrate:task6                  does it
//
// Creates the indexes of the models the dashboard reads, fills publishedAt on published titles that have none,
// and (only when AUDIT_RETENTION_DAYS > 0) adds a TTL index to the audit log. syncIndexes() is never used.
import "dotenv/config";
import mongoose from "mongoose";
import User from "../models/User.js";
import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import Episode from "../models/Episode.js";
import ViewEvent from "../models/ViewEvent.js";
import Watchlist from "../models/Watchlist.js";
import Session from "../models/Session.js";
import Subscription from "../models/Subscription.js";
import Payment from "../models/Payment.js";
import AuditLog from "../models/AuditLog.js";
import { env } from "../config/env.js";

const dryRun = process.argv.includes("--dry-run");
const tag = dryRun ? "[dry-run] " : "";
const TTL_NAME = "audit_ttl";
let changes = 0;
let failed = 0;

const indexesOf = async (collection) => {
  try {
    return await collection.indexes();
  } catch (error) {
    if (error.codeName === "NamespaceNotFound" || error.code === 26) return [];
    throw error;
  }
};
const signature = (key) => JSON.stringify(Object.entries(key));
// Text indexes are stored under a different key shape, so compare them as "a text index".
const sameIndex = (existing, key) =>
  Object.values(key).includes("text") ? Boolean(existing.textIndexVersion) : signature(existing.key) === signature(key);

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
  // Otherwise Mongoose builds indexes on connect and --dry-run would change the database.
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
  await mongoose.connect(process.env.MONGO_URI);

  for (const model of [User, Movie, Series, Episode, ViewEvent, Watchlist, Session, Subscription, Payment, AuditLog]) {
    const { collection } = model;
    const have = await indexesOf(collection);
    for (const [key, options] of model.schema.indexes()) {
      if (have.some((index) => sameIndex(index, key))) continue;
      const label = `${collection.collectionName} ${JSON.stringify(key)}`;
      if (!dryRun) {
        const { background: _ignored, ...clean } = options;
        try {
          await collection.createIndex(key, clean);
        } catch (error) {
          failed += 1;
          console.error(`index ${label} FAILED: ${error.message}`);
          continue;
        }
      }
      changes += 1;
      console.log(`${tag}index ${label}`);
    }
  }

  // Titles published before publishedAt existed: the creation date is the best answer available.
  for (const model of [Movie, Series]) {
    const filter = { isPublished: { $ne: false }, publishedAt: null };
    const count = await model.collection.countDocuments(filter);
    if (count && !dryRun) await model.collection.updateMany(filter, [{ $set: { publishedAt: "$createdAt" } }]);
    changes += count;
    console.log(`${tag}${model.collection.collectionName}: publishedAt filled on ${count}`);
  }

  const days = env.AUDIT_RETENTION_DAYS;
  const seconds = days * 86400;
  const ttl = (await indexesOf(AuditLog.collection)).find((index) => index.name === TTL_NAME);
  if ((ttl?.expireAfterSeconds ?? 0) !== seconds) {
    if (!dryRun) {
      if (ttl) await AuditLog.collection.dropIndex(TTL_NAME);
      if (days) await AuditLog.collection.createIndex({ createdAt: 1 }, { name: TTL_NAME, expireAfterSeconds: seconds });
    }
    changes += 1;
    console.log(`${tag}audit retention: ${days ? `${days} days` : "keep forever"}`);
  }

  console.log(`\n${tag}${changes} changes${failed ? `, ${failed} FAILED` : ""}`);
  if (failed) process.exitCode = 1;
};

try {
  await run();
} catch (error) {
  console.error("Migration failed:", error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
