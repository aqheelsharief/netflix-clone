import test from "node:test";
import assert from "node:assert/strict";
const { findOrphans } = await import("../utils/orphanSweep.js");

const NOW = 1_000_000_000;
const old = NOW - 60 * 60 * 1000;
test("findOrphans: unreferenced old files are orphans; young, referenced and dotfiles are not", () => {
  const files = [
    { name: "video-used-movie.mp4", mtimeMs: old },
    { name: "video-used-episode.mp4", mtimeMs: old },
    { name: "video-orphan.mp4", mtimeMs: old },
    { name: "video-young-orphan.mp4", mtimeMs: NOW - 60 * 1000 },
    { name: ".gitkeep", mtimeMs: old },
  ];
  const referenced = ["/uploads/videos/video-used-movie.mp4", "/uploads/videos/video-used-episode.mp4", "https://cdn.example.com/x.mp4", "", null];
  assert.deepEqual(findOrphans({ files, referenced, now: NOW }), { orphans: ["video-orphan.mp4"], skippedYoung: 1 });
  assert.deepEqual(findOrphans({ files: [], referenced: [], now: NOW }), { orphans: [], skippedYoung: 0 });
});
