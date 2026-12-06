// Demo data for Task 5: one series, 2 seasons, 3 episodes each. Safe to run twice (looks up title + year).
//   npm run seed:series
// Needs at least one existing movie whose video file is on disk: its file is COPIED once per episode, because two
// episodes must never share a file (deleting one would break the other). Everything is created as a draft and then
// published through the same rules the admin API uses.
import "dotenv/config";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import mongoose from "mongoose";
import Movie from "../models/Movie.js";
import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import { VIDEO_DIR, videoUrlFor } from "../config/paths.js";
import { resolveUploadPath } from "../utils/safeUnlink.js";
import { assertCanPublishEpisode, assertCanPublishSeason, assertCanPublishSeries } from "../services/adminCatalogService.js";

const TITLE = "Demo Series";
const YEAR = 2024;

const findSourceVideo = async () => {
  const movies = await Movie.find({ videoUrl: { $exists: true, $ne: "" } }).select("videoUrl poster backdrop").lean();
  for (const movie of movies) {
    const file = resolveUploadPath(movie.videoUrl);
    if (file && fs.existsSync(file)) return { file, movie };
  }
  throw new Error("No movie with a video file on disk to copy. Upload one movie first.");
};

const copyVideo = async (source) => {
  const name = `video-${crypto.randomUUID()}${path.extname(source)}`;
  await fs.promises.copyFile(source, path.join(VIDEO_DIR, name));
  return videoUrlFor(name);
};

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
  await mongoose.connect(process.env.MONGO_URI);

  let series = await Series.findOne({ title: TITLE, releaseYear: YEAR }).collation({ locale: "en", strength: 2 });
  if (series) {
    console.log(`"${TITLE}" already exists ... nothing to do`);
    return;
  }

  const { file, movie } = await findSourceVideo();
  const copied = [];
  try {
    series = await Series.create({
      title: TITLE,
      description: "A demo series for testing seasons, episodes, Continue Watching and next-episode.",
      poster: movie.poster,
      backdrop: movie.backdrop,
      genres: ["Drama", "Mystery"],
      cast: ["Demo Actor"],
      releaseYear: YEAR,
      maturityRating: "13+",
      isPublished: false,
    });

    for (const seasonNumber of [1, 2]) {
      const season = await Season.create({ series: series._id, seasonNumber, title: `Season ${seasonNumber}`, isPublished: false });
      for (const episodeNumber of [1, 2, 3]) {
        const videoUrl = await copyVideo(file);
        copied.push(videoUrl);
        await Episode.create({
          series: series._id,
          season: season._id,
          seasonNumber,
          episodeNumber,
          title: `S${seasonNumber}E${episodeNumber}`,
          description: "Demo episode.",
          durationSec: 600,
          thumbnail: movie.backdrop,
          videoUrl,
          introStartSec: 5,
          introEndSec: 25,
          isPublished: false,
        });
      }
    }

    // bottom-up, with the same rules as the API (episodes, then seasons, then the series)
    for (const episode of await Episode.find({ series: series._id })) {
      assertCanPublishEpisode(episode);
      episode.isPublished = true;
      await episode.save();
    }
    for (const season of await Season.find({ series: series._id })) {
      await assertCanPublishSeason(season);
      season.isPublished = true;
      await season.save();
    }
    await assertCanPublishSeries(series);
    series.isPublished = true;
    await series.save();
    console.log(`created "${TITLE}": 2 seasons, 6 episodes, published`);
  } catch (error) {
    // do not leave half a series behind
    if (series) {
      await Episode.deleteMany({ series: series._id });
      await Season.deleteMany({ series: series._id });
      await Series.deleteMany({ _id: series._id });
    }
    for (const url of copied) {
      const abs = resolveUploadPath(url);
      if (abs) await fs.promises.rm(abs, { force: true });
    }
    throw error;
  }
};

run()
  .then(async () => { await mongoose.disconnect(); })
  .catch(async (error) => {
    console.error(error.message);
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
  });
