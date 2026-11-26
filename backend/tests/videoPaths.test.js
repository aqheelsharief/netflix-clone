import test from "node:test";
import assert from "node:assert/strict";
import path from "path";
import { VIDEO_DIR, resolveVideoFile } from "../config/paths.js";
import { statVideoFile } from "../utils/videoFile.js";

// Whatever is stored in Movie.videoUrl, the streamer may only ever touch files INSIDE uploads/videos.

const inside = (file) => file === null || file.startsWith(VIDEO_DIR + path.sep);

test("path tricks never resolve outside the video folder", () => {
  const evil = [
    "/uploads/videos/../../.env",
    "/uploads/videos/../../../etc/passwd",
    "/uploads/videos/..%2f..%2f.env",
    "/uploads/videos/a/../../x.mp4",
    "/uploads/videos/..\\..\\.env",
    "/uploads/videos//etc/passwd",
    "/uploads/videos/\0evil.mp4",
  ];
  for (const url of evil) assert.ok(inside(resolveVideoFile(url)), url);
});

test("only the file NAME is used: ../ segments cannot pick another folder", () => {
  assert.equal(resolveVideoFile("/uploads/videos/../../.env"), path.join(VIDEO_DIR, ".env"));
});

test("anything that is not a local /uploads/videos/ path is refused", () => {
  for (const url of ["https://example.com/a.mp4", "http://x/a.mp4", "/etc/passwd", "uploads/videos/a.mp4", "", null, undefined, 42]) {
    assert.equal(resolveVideoFile(url), null, String(url));
  }
});

test("statVideoFile: external link -> 422, missing file -> 404 (never a 500)", async () => {
  await assert.rejects(statVideoFile("https://example.com/a.mp4"), { status: 422, code: "VIDEO_UNAVAILABLE" });
  await assert.rejects(statVideoFile("/uploads/videos/definitely-not-here.mp4"), { status: 404, code: "VIDEO_NOT_FOUND" });
  await assert.rejects(statVideoFile("/uploads/videos/../../.env"), { status: 404, code: "VIDEO_NOT_FOUND" });
});
