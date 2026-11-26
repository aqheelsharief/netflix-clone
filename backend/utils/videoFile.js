import fs from "fs";
import path from "path";
import HttpError from "./HttpError.js";
import { resolveVideoFile } from "../config/paths.js";

const CONTENT_TYPES = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".mpeg": "video/mpeg",
};

export const contentTypeFor = (filePath) =>
  CONTENT_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";

// Movie.videoUrl ("/uploads/videos/x.mp4") -> { filePath, size, mtimeMs, contentType }.
// resolveVideoFile() (config/paths.js) keeps only the file NAME and checks the result is inside
// VIDEO_DIR, so "../../etc/passwd" style values can never escape the uploads folder.
export const statVideoFile = async (videoUrl) => {
  const filePath = resolveVideoFile(videoUrl);
  if (!filePath) {
    throw new HttpError(422, "This video cannot be streamed", "VIDEO_UNAVAILABLE");
  }

  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new HttpError(404, "Video file is missing", "VIDEO_NOT_FOUND");
    }
    throw error;
  }
  if (!stat.isFile()) throw new HttpError(404, "Video file is missing", "VIDEO_NOT_FOUND");

  return {
    filePath,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    contentType: contentTypeFor(filePath),
  };
};
