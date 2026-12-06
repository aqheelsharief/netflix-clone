// Pure part of scripts/sweep-orphan-videos.js (testable without a database or a disk).
// files: [{ name, mtimeMs }] found in uploads/videos. referenced: stored videoUrl values (Movie + Episode).
// Returns the file names nobody references. Files younger than minAgeMs are skipped: they may still be mid-upload.
import { VIDEO_URL_PREFIX } from "../config/paths.js";

export const findOrphans = ({ files, referenced, now = Date.now(), minAgeMs = 10 * 60 * 1000 }) => {
  const used = new Set(
    referenced
      .filter((url) => typeof url === "string" && url.startsWith(VIDEO_URL_PREFIX))
      .map((url) => url.slice(VIDEO_URL_PREFIX.length)),
  );
  const orphans = [];
  let skippedYoung = 0;
  for (const file of files) {
    if (file.name.startsWith(".")) continue; // .gitkeep and friends
    if (used.has(file.name)) continue;
    if (now - file.mtimeMs < minAgeMs) {
      skippedYoung += 1;
      continue;
    }
    orphans.push(file.name);
  }
  return { orphans, skippedYoung };
};
