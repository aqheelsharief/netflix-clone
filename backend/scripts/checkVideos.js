// Lists movies whose video file is missing on disk (or cannot be streamed), so you can fix or
// delete them before a demo. Read-only: it never changes anything.
//
//   npm run check:videos        (or: node scripts/checkVideos.js)
import "dotenv/config";
import fs from "fs";
import mongoose from "mongoose";
import Movie from "../models/Movie.js";
import { resolveVideoFile } from "../config/paths.js";

const run = async () => {
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);
  const movies = await Movie.find({}).select("title videoUrl isPublished").lean();

  const problems = [];
  for (const movie of movies) {
    const file = resolveVideoFile(movie.videoUrl);
    if (!file) {
      problems.push([movie, "videoUrl is not a local /uploads/videos/ file (external links cannot be streamed)"]);
    } else if (!fs.existsSync(file)) {
      problems.push([movie, "file is missing on disk"]);
    }
  }

  console.log(`${movies.length} movies checked, ${problems.length} problem(s).`);
  for (const [movie, reason] of problems) {
    console.log(`- ${movie._id}  "${movie.title}"  ${movie.isPublished ? "[published]" : "[draft]"}  ${movie.videoUrl || "(empty)"}\n    ${reason}`);
  }
  await mongoose.disconnect();
  process.exit(problems.length ? 1 : 0);
};

run().catch((error) => {
  console.error(error.message);
  process.exit(2);
});
