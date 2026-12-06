import fs from "fs";
import path from "path";
import { UPLOAD_ROOT, VIDEO_URL_PREFIX, VIDEO_DIR } from "../config/paths.js";

/*
| The ONLY place that deletes uploaded files in Task 5 (doc 4 rule 9).
|   resolveUploadPath(videoUrl) -> absolute path inside uploads/videos, or null for anything else
|   safeUnlink(absPath)         -> true if removed or already gone, false if it gave up. NEVER throws.
*/

const insideRoot = (absPath, root) => {
  if (typeof absPath !== "string" || !absPath || !path.isAbsolute(absPath)) return false;
  return path.resolve(absPath).startsWith(path.resolve(root) + path.sep); // trailing separator: "uploads-evil" is not "uploads"
};

export const resolveUploadPath = (videoUrl) => {
  if (typeof videoUrl !== "string" || !videoUrl.startsWith(VIDEO_URL_PREFIX)) return null;
  const name = videoUrl.slice(VIDEO_URL_PREFIX.length);
  // exactly one plain file name: no slash, backslash, dot-dot, NUL or empty name
  if (!name || name.includes("/") || name.includes("\\") || name.includes("\0") || name === "." || name.includes("..")) return null;
  const absolute = path.join(VIDEO_DIR, name);
  return insideRoot(absolute, VIDEO_DIR) ? absolute : null;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const safeUnlink = async (absPath, { root = UPLOAD_ROOT, unlink = fs.promises.unlink, retryDelayMs = 100, log = console } = {}) => {
  if (!insideRoot(absPath, root)) {
    log.error("[safeUnlink] refused a path outside uploads/");
    return false;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await unlink(absPath);
      return true;
    } catch (error) {
      if (error?.code === "ENOENT") return true; // already gone is success
      const busy = error?.code === "EBUSY" || error?.code === "EPERM";
      if (busy && attempt === 0) {
        await sleep(retryDelayMs); // Windows: a probe or stream may still hold the file
        continue;
      }
      log.error(`[safeUnlink] could not remove ${path.relative(root, absPath)}: ${error?.code ?? error?.message}`);
      return false;
    }
  }
  return false;
};

// Remove several files, never throw. { removed, failed, failedPaths }
export const unlinkAll = async (paths, options) => {
  const result = { removed: 0, failed: 0, failedPaths: [] };
  for (const p of paths) {
    if (await safeUnlink(p, options)) result.removed += 1;
    else {
      result.failed += 1;
      result.failedPaths.push(p);
    }
  }
  return result;
};
