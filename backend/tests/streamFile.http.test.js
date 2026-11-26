import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import crypto from "crypto";
import { streamFile } from "../utils/streamFile.js";

// Real HTTP server + a real file on disk: checks status, headers AND the exact bytes.

const SIZE = 1000;
let dir;
let filePath;
let bytes;
let server;
let base;
let mtimeMs;
let missingPath; // a file that "exists" in the stat we hand over but is gone on disk

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "stream-test-"));
  filePath = path.join(dir, "clip.mp4");
  bytes = crypto.randomBytes(SIZE);
  fs.writeFileSync(filePath, bytes);
  mtimeMs = fs.statSync(filePath).mtimeMs;
  missingPath = path.join(dir, "gone.mp4");

  server = http.createServer(async (req, res) => {
    try {
      if (req.url === "/empty") {
        const emptyPath = path.join(dir, "empty.mp4");
        fs.writeFileSync(emptyPath, "");
        return await streamFile(req, res, { filePath: emptyPath, size: 0, mtimeMs, contentType: "video/mp4" });
      }
      if (req.url === "/missing") {
        return await streamFile(req, res, { filePath: missingPath, size: SIZE, mtimeMs, contentType: "video/mp4" });
      }
      await streamFile(req, res, { filePath, size: SIZE, mtimeMs, contentType: "video/mp4" });
    } catch (error) {
      res.writeHead(error.status || 500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: error.code }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

const request = (urlPath, { method = "GET", headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(base + urlPath, { method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });

const withRange = (range, extra = {}) => ({ headers: { Range: range, ...extra } });

test("no Range: 200 with the whole file", async () => {
  const r = await request("/");
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-length"], "1000");
  assert.equal(r.headers["accept-ranges"], "bytes");
  assert.equal(r.headers["content-type"], "video/mp4");
  assert.equal(r.headers["cache-control"], "private, no-store");
  assert.ok(r.headers.etag.startsWith('W/"'));
  assert.ok(r.body.equals(bytes));
});

test("bytes=0-99: 206 with Content-Range and exactly those bytes", async () => {
  const r = await request("/", withRange("bytes=0-99"));
  assert.equal(r.status, 206);
  assert.equal(r.headers["content-range"], "bytes 0-99/1000");
  assert.equal(r.headers["content-length"], "100");
  assert.ok(r.body.equals(bytes.subarray(0, 100)));
});

test("bytes=500-: from the middle to the end", async () => {
  const r = await request("/", withRange("bytes=500-"));
  assert.equal(r.status, 206);
  assert.equal(r.headers["content-range"], "bytes 500-999/1000");
  assert.equal(r.headers["content-length"], "500");
  assert.ok(r.body.equals(bytes.subarray(500)));
});

test("bytes=-100: the last 100 bytes", async () => {
  const r = await request("/", withRange("bytes=-100"));
  assert.equal(r.status, 206);
  assert.equal(r.headers["content-range"], "bytes 900-999/1000");
  assert.ok(r.body.equals(bytes.subarray(900)));
});

test("bytes=0- is 206 (not 200) and carries the whole file", async () => {
  const r = await request("/", withRange("bytes=0-"));
  assert.equal(r.status, 206);
  assert.equal(r.headers["content-range"], "bytes 0-999/1000");
  assert.ok(r.body.equals(bytes));
});

test("end past the file is clamped; suffix bigger than the file gives the whole file", async () => {
  const a = await request("/", withRange("bytes=900-5000"));
  assert.equal(a.status, 206);
  assert.equal(a.headers["content-range"], "bytes 900-999/1000");
  assert.ok(a.body.equals(bytes.subarray(900)));

  const b = await request("/", withRange("bytes=-5000"));
  assert.equal(b.status, 206);
  assert.equal(b.headers["content-range"], "bytes 0-999/1000");
});

test("bytes=0-0 is one byte", async () => {
  const r = await request("/", withRange("bytes=0-0"));
  assert.equal(r.status, 206);
  assert.equal(r.headers["content-length"], "1");
  assert.ok(r.body.equals(bytes.subarray(0, 1)));
});

test("unsatisfiable ranges: 416 with Content-Range bytes */size and no body", async () => {
  for (const header of ["bytes=1000-1100", "bytes=2000-", "bytes=-0"]) {
    const r = await request("/", withRange(header));
    assert.equal(r.status, 416, header);
    assert.equal(r.headers["content-range"], "bytes */1000", header);
    assert.equal(r.body.length, 0, header);
  }
});

test("invalid or multi ranges are ignored: 200 with the whole file", async () => {
  for (const header of ["bytes=100-50", "bytes=0-1,5-6", "bytes=abc", "bytes=", "items=0-5"]) {
    const r = await request("/", withRange(header));
    assert.equal(r.status, 200, header);
    assert.ok(r.body.equals(bytes), header);
  }
});

test("HEAD: headers only, never a body", async () => {
  const plain = await request("/", { method: "HEAD" });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers["content-length"], "1000");
  assert.equal(plain.body.length, 0);

  const ranged = await request("/", { method: "HEAD", ...withRange("bytes=0-99") });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers["content-range"], "bytes 0-99/1000");
  assert.equal(ranged.headers["content-length"], "100");
  assert.equal(ranged.body.length, 0);
});

test("empty file: 200 with length 0; any Range is 416 bytes */0", async () => {
  const plain = await request("/empty");
  assert.equal(plain.status, 200);
  assert.equal(plain.headers["content-length"], "0");

  const ranged = await request("/empty", withRange("bytes=0-"));
  assert.equal(ranged.status, 416);
  assert.equal(ranged.headers["content-range"], "bytes */0");
});

test("If-Range: matching validator keeps the range, a different one sends the whole file", async () => {
  const first = await request("/");
  const etag = first.headers.etag;

  const same = await request("/", withRange("bytes=0-99", { "If-Range": etag }));
  assert.equal(same.status, 206);

  const sameDate = await request("/", withRange("bytes=0-99", { "If-Range": first.headers["last-modified"] }));
  assert.equal(sameDate.status, 206);

  const other = await request("/", withRange("bytes=0-99", { "If-Range": 'W/"stale"' }));
  assert.equal(other.status, 200);
  assert.ok(other.body.equals(bytes));
});

test("a file that vanished before opening is a clean 404 (no half-sent response)", async () => {
  const r = await request("/missing", withRange("bytes=0-99"));
  assert.equal(r.status, 404);
  assert.equal(JSON.parse(r.body.toString()).code, "VIDEO_NOT_FOUND");
});

test("aborted requests (every seek does this) do not leak file handles", async (t) => {
  const fdDir = "/proc/self/fd";
  if (!fs.existsSync(fdDir)) return t.skip("needs /proc (Linux)");

  const big = path.join(dir, "big.bin");
  fs.writeFileSync(big, crypto.randomBytes(8 * 1024 * 1024));
  const bigStat = fs.statSync(big);
  const bigServer = http.createServer((req, res) =>
    streamFile(req, res, { filePath: big, size: bigStat.size, mtimeMs: bigStat.mtimeMs, contentType: "video/mp4" }).catch(() => res.end()),
  );
  await new Promise((resolve) => bigServer.listen(0, "127.0.0.1", resolve));
  const port = bigServer.address().port;

  const before = fs.readdirSync(fdDir).length;
  for (let i = 0; i < 100; i++) {
    await new Promise((resolve) => {
      const req = http.get({ host: "127.0.0.1", port, path: "/", headers: { Range: "bytes=0-" } }, (res) => {
        res.once("data", () => {
          req.destroy(); // hang up after the first chunk, like a browser seeking elsewhere
          resolve();
        });
      });
      req.on("error", () => {});
    });
  }
  await new Promise((r) => setTimeout(r, 300)); // let the server notice every hang-up
  const after = fs.readdirSync(fdDir).length;
  await new Promise((resolve) => bigServer.close(resolve));

  assert.ok(after - before < 10, `open file descriptors grew from ${before} to ${after}`);
});
