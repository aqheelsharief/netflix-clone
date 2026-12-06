// Finds video files in uploads/videos that no Movie or Episode points at.
//   npm run sweep:videos              dry run: only lists them
//   npm run sweep:videos -- --delete  removes them (through safeUnlink)
// Files younger than 10 minutes are skipped (an upload may still be saving). Run it after the smoke script:
// it must print "0 orphan files".
import "dotenv/config";
import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import Movie from "../models/Movie.js";
import Episode from "../models/Episode.js";
import { VIDEO_DIR } from "../config/paths.js";
import { findOrphans } from "../utils/orphanSweep.js";
import { safeUnlink } from "../utils/safeUnlink.js";

const doDelete = process.argv.includes("--delete");

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
  await mongoose.connect(process.env.MONGO_URI);

  const [movies, episodes] = await Promise.all([Movie.find().select("videoUrl").lean(), Episode.find().select("videoUrl").lean()]);
  const referenced = [...movies, ...episodes].map((row) => row.videoUrl);

  const names = fs.existsSync(VIDEO_DIR) ? await fs.promises.readdir(VIDEO_DIR) : [];
  const files = [];
  for (const name of names) {
    const stat = await fs.promises.stat(path.join(VIDEO_DIR, name));
    if (stat.isFile()) files.push({ name, mtimeMs: stat.mtimeMs });
  }

  const { orphans, skippedYoung } = findOrphans({ files, referenced });
  for (const name of orphans) {
    if (!doDelete) console.log(`orphan: ${name}`);
    else console.log(`${(await safeUnlink(path.join(VIDEO_DIR, name))) ? "removed" : "FAILED "}: ${name}`);
  }
  console.log(`${orphans.length} orphan file(s)${doDelete ? " (delete mode)" : " (dry run, pass --delete to remove)"}; ${skippedYoung} too new to judge; ${files.length} file(s) scanned`);
};

run()
  .then(async () => { await mongoose.disconnect(); })
  .catch(async (error) => {
    console.error(error.message);
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
  });
