import fs from "fs";
import { pipeline } from "stream";
import HttpError from "./HttpError.js";
import { parseRange } from "./rangeParser.js";

export const streamFile = async (req, res, { filePath, size, mtimeMs, contentType }) => {
  const mtime = new Date(Math.floor(mtimeMs / 1000) * 1000); // HTTP dates have 1s resolution
  const etag = `W/"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"`;
  const lastModified = mtime.toUTCString();

  let range = parseRange(req.headers.range, size);

  // If-Range: only honour the Range if the client's copy is still the same file.
  const ifRange = req.headers["if-range"];
  if (range.type === "range" && ifRange) {
    const sameEtag = ifRange === etag;
    const sameDate = new Date(ifRange).getTime() === mtime.getTime();
    if (!sameEtag && !sameDate) range = { type: "none" };
  }

  const headers = {
    "Accept-Ranges": "bytes",
    "Content-Type": contentType,
    "Cache-Control": "private, no-store", // the URL holds a short-lived token: never cache it
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
    "Last-Modified": lastModified,
  };

  if (range.type === "unsatisfiable") {
    res.writeHead(416, {
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes */${size}`,
      "Content-Length": 0,
      "Cache-Control": "private, no-store",
    });
    res.end();
    return;
  }

  let status = 200;
  let start = 0;
  let end = size - 1;
  if (range.type === "range") {
    status = 206;
    ({ start, end } = range);
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  const length = size === 0 ? 0 : end - start + 1;
  headers["Content-Length"] = length;

  if (req.method === "HEAD" || length === 0) {
    res.writeHead(status, headers);
    res.end();
    return;
  }

  let handle;
  try {
    handle = await fs.promises.open(filePath, "r");
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new HttpError(404, "Video file is missing", "VIDEO_NOT_FOUND");
    }
    throw error;
  }

  // The browser can hang up while we were awaiting open() (every seek cancels the
  // previous request). Piping into a destroyed response throws
  // ERR_STREAM_UNABLE_TO_PIPE, and a handle nobody closes crashes Node 20+ when it is
  // garbage collected ("A FileHandle object was closed during garbage collection").
  // So: stop early if the client is gone, and ALWAYS close the handle ourselves.
  const clientGone = () => req.destroyed || res.destroyed || res.writableEnded;
  const closeHandle = () => handle.close().catch(() => {}); // safe to call twice

  if (clientGone()) {
    await closeHandle();
    return;
  }

  let body;
  try {
    res.writeHead(status, headers);
    body = handle.createReadStream({ start, end, autoClose: true });
    // A stream with no 'error' listener turns any late read error (for example the
    // handle being closed under it) into an uncaught exception that kills the server.
    body.on("error", () => {});

    await new Promise((resolve) => {
      pipeline(body, res, (error) => {
        // ERR_STREAM_PREMATURE_CLOSE = the browser hung up (seek, tab closed): normal.
        if (error && error.code !== "ERR_STREAM_PREMATURE_CLOSE") {
          console.error("[stream] error while sending video:", error.message);
          if (!res.destroyed) res.destroy();
        }
        resolve();
      });
    });
  } catch (error) {
    // pipeline() itself can throw if the response died between the check and the call.
    if (error.code === "ERR_STREAM_UNABLE_TO_PIPE" || clientGone()) return;
    throw error;
  } finally {
    if (body && !body.destroyed) body.destroy();
    await closeHandle();
  }
};
