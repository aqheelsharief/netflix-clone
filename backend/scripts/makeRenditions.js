// Usage:  npm run billing:renditions -- --content movie:<id> [--yes]
// Makes 480p / 720p / 1080p copies of a movie or episode with ffmpeg and stores them in `renditions`.
// Without renditions the plan's quality cap cannot reduce a file (it plays the original).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { isMain, runCli } from "./lib/billingCli.js";

export const USAGE = `Create quality renditions for one title with ffmpeg.

  node scripts/makeRenditions.js --content movie:<id>   (or episode:<id>) [--yes]

  needs ffmpeg and ffprobe on your PATH (Windows: install ffmpeg, then add its bin folder to PATH)
  renditions larger than the source height are skipped; the original file is never touched
  --yes  actually encode (default is a dry run)`;

export const QUALITIES = Object.freeze([480, 720, 1080]);
export const SAFE_NAME = /^[A-Za-z0-9._-]+\.mp4$/;

export const parseContent = (value) => {
  const m = /^(movie|episode):([a-f0-9]{24})$/i.exec(String(value ?? ""));
  if (!m) throw new Error("--content must look like movie:<24-char id> or episode:<24-char id>");
  return { type: m[1].toLowerCase(), id: m[2] };
};

// "my movie (2020)'s.mkv" -> "my_movie_2020_s" : only characters the renditions schema accepts.
export const safeStem = (filename) => {
  const stem = path.parse(filename).name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "");
  return stem || "video";
};
export const renditionFilename = (sourceFilename, quality) => `${safeStem(sourceFilename)}-${quality}p.mp4`;

export const chooseQualities = (sourceHeight, qualities = QUALITIES) => qualities.filter((q) => q <= sourceHeight);

// An array, never a shell string: whatever is in the file name stays ONE argument.
export const buildFfmpegArgs = ({ input, output, height }) => [
  "-hide_banner", "-loglevel", "error",
  "-n", // never overwrite an existing file
  "-i", input,
  "-vf", `scale=-2:${height}`,
  "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
  "-c:a", "aac", "-b:a", "128k",
  "-movflags", "+faststart",
  output,
];

export const buildProbeArgs = (input) => ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=height", "-of", "csv=p=0", input];

const run = (command, args, { collect = false } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", collect ? "pipe" : "ignore", "pipe"] });
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => void (out += d));
    child.stderr.on("data", (d) => void (err = (err + d).slice(-500)));
    child.on("error", (e) => reject(e.code === "ENOENT" ? new Error(`${command} was not found on your PATH`) : e));
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} exited with code ${code}: ${err.trim().split("\n").pop() ?? ""}`))));
  });

export const INSTALL_HELP = "Install ffmpeg: Windows: download from ffmpeg.org (or `winget install ffmpeg`) and add its bin folder to PATH. macOS: brew install ffmpeg. Linux: apt install ffmpeg.";

export const checkFfmpeg = async (exec = run) => {
  try {
    await exec("ffmpeg", ["-version"]);
    await exec("ffprobe", ["-version"]);
  } catch (error) {
    throw new Error(`${error.message}. ${INSTALL_HELP}`);
  }
};

/*
  deps: loadDoc({type,id}) -> {title, videoUrl, renditions}, resolveFile(videoUrl) -> abs path | null,
        saveRenditions({type,id}, list), exec(command,args,opts), exists(path), unlink(path), log
*/
export const runRenditions = async ({ flags, deps }) => {
  const { log } = deps;
  const target = parseContent(flags.content);
  const doc = await deps.loadDoc(target);
  if (!doc) throw new Error(`No ${target.type} with id ${target.id}`);
  const source = deps.resolveFile(doc.videoUrl);
  if (!source || !deps.exists(source)) throw new Error("The original video file is not in the uploads folder");

  const probe = await deps.exec("ffprobe", buildProbeArgs(source), { collect: true });
  const height = Number.parseInt(String(probe).trim().split("\n")[0], 10);
  if (!Number.isInteger(height) || height <= 0) throw new Error("Could not read the video height");

  const qualities = chooseQualities(height);
  const skippedTooBig = QUALITIES.filter((q) => !qualities.includes(q));
  log(`"${doc.title}": source is ${height}p. will make ${qualities.length ? qualities.map((q) => `${q}p`).join(", ") : "nothing"}${skippedTooBig.length ? ` (skipping ${skippedTooBig.map((q) => `${q}p`).join(", ")}: larger than the source)` : ""}`);
  if (!qualities.length) return [];
  if (!flags.yes) {
    log("dry run: nothing changed. Add --yes to encode (this can take a while).");
    return [];
  }

  const made = [];
  for (const quality of qualities) {
    const filename = renditionFilename(path.basename(source), quality);
    if (!SAFE_NAME.test(filename)) throw new Error("Could not build a safe output file name");
    const output = path.join(path.dirname(source), filename);
    if (path.resolve(output) === path.resolve(source)) throw new Error("Refusing to overwrite the original file");
    if (deps.exists(output)) {
      log(`${quality}p: ${filename} already exists, keeping it`);
      made.push({ quality, filename });
      continue;
    }
    log(`${quality}p: encoding ${filename} ...`);
    try {
      await deps.exec("ffmpeg", buildFfmpegArgs({ input: source, output, height: quality })); // one at a time
    } catch (error) {
      await deps.unlink(output).catch(() => {}); // delete the partial file
      throw error;
    }
    made.push({ quality, filename });
  }

  const keep = (doc.renditions ?? []).filter((r) => !made.some((m) => m.quality === r.quality));
  const list = [...keep, ...made].sort((a, b) => a.quality - b.quality);
  await deps.saveRenditions(target, list);
  log(`saved ${list.length} rendition(s): ${list.map((r) => `${r.quality}p`).join(", ")}`);
  return made;
};

if (isMain(import.meta.url)) {
  await runCli({
    usage: USAGE,
    spec: { content: { type: "string" }, yes: { type: "boolean" } },
    main: async ({ flags, log }) => {
      parseContent(flags.content); // fail on bad input before touching ffmpeg or the DB
      await checkFfmpeg();
      const { default: Movie } = await import("../models/Movie.js");
      const { default: Episode } = await import("../models/Episode.js");
      const { resolveVideoFile } = await import("../config/paths.js");
      const model = (type) => (type === "movie" ? Movie : Episode);
      await runRenditions({
        flags,
        deps: {
          log, exec: run, exists: fs.existsSync, unlink: fs.promises.unlink, resolveFile: resolveVideoFile,
          loadDoc: ({ type, id }) => model(type).findById(id).select("title videoUrl renditions").lean(),
          saveRenditions: async ({ type, id }, list) => {
            const doc = await model(type).findById(id);
            doc.renditions = list;
            await doc.save(); // schema validators check the file names and qualities
          },
        },
      });
    },
  });
}
