import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { getPlayable, assertPlayableType } = await import("../services/contentResolver.js");
const { fakeModel, catalogModels, NOW, future } = await import("./fakeDb.js");

const OID = (n) => String(n).padStart(24, "0");
const mk = () => {
  const m = catalogModels({ Movie: fakeModel([{ _id: OID(1), title: "Film", videoUrl: "/uploads/videos/v.mp4", maturityRating: "13+", isPublished: true }, { _id: OID(2), title: "Draft", videoUrl: "/x", maturityRating: "All", isPublished: false }]) });
  // the resolver validates 24-hex ids, so give the catalog 24-hex ids
  const remap = (id) => OID(parseInt(Buffer.from(id).toString("hex").slice(0, 12), 16) % 1e9 + 100);
  const idMap = new Map();
  const get = (id) => { if (!idMap.has(id)) idMap.set(id, remap(id)); return idMap.get(id); };
  for (const col of ["Series", "Season", "Episode"]) {
    for (const d of m[col].docs) {
      d._id = get(d._id);
      if (d.series) d.series = get(d.series);
      if (d.season) d.season = get(d.season);
    }
  }
  return { m, id: get };
};

test("episode: returns the SERIES rating, the file and the series id", async () => {
  const { m, id } = mk();
  const p = await getPlayable("episode", id("a11"), { models: m, now: NOW });
  assert.equal(p.maturityRating, "13+");
  assert.equal(p.seriesId, id("sA"));
  assert.equal(p.contentType, "episode");
  assert.equal(p.videoUrl, "/uploads/videos/video-x.mp4");
  assert.deepEqual([p.seasonNumber, p.episodeNumber], [1, 1]);
  const kids = await getPlayable("episode", id("b11"), { models: m, now: NOW });
  assert.equal(kids.maturityRating, "16+");
});

test("episode: any hidden link in the chain is a 404, unknown id is a 404", async () => {
  const { m, id } = mk();
  const notFound = (e) => e.status === 404 && e.code === "NOT_FOUND";
  await assert.rejects(getPlayable("episode", id("a31"), { models: m, now: NOW }), notFound); // draft season
  await assert.rejects(getPlayable("episode", id("c11"), { models: m, now: NOW }), notFound); // draft series
  await assert.rejects(getPlayable("episode", OID(999999), { models: m, now: NOW }), notFound);
  m.Episode.docs.find((d) => d._id === id("a12")).releaseDate = future;
  await assert.rejects(getPlayable("episode", id("a12"), { models: m, now: NOW }), notFound);
});

test("episode: allowUnpublished (admin preview) skips visibility but not existence", async () => {
  const { m, id } = mk();
  const p = await getPlayable("episode", id("c11"), { models: m, now: NOW, allowUnpublished: true });
  assert.equal(p.maturityRating, "All");
  await assert.rejects(getPlayable("episode", OID(999999), { models: m, allowUnpublished: true }), (e) => e.status === 404);
});

test("movies still resolve exactly as before; bad ids and types are rejected", async () => {
  const { m } = mk();
  const movie = await getPlayable("movie", OID(1), { models: m });
  assert.deepEqual(movie, { contentType: "movie", contentId: OID(1), title: "Film", videoUrl: "/uploads/videos/v.mp4", maturityRating: "13+" });
  await assert.rejects(getPlayable("movie", OID(2), { models: m }), (e) => e.status === 404); // unpublished
  assert.equal((await getPlayable("movie", OID(2), { models: m, allowUnpublished: true })).title, "Draft");
  await assert.rejects(getPlayable("movie", "not-an-id", { models: m }), (e) => e.status === 400 && e.code === "VALIDATION_ERROR");
  await assert.rejects(getPlayable("series", OID(1), { models: m }), (e) => e.code === "UNSUPPORTED_CONTENT_TYPE");
});

test("HTTP layer accepts movie and episode; series and junk are refused", () => {
  assert.doesNotThrow(() => assertPlayableType("movie"));
  assert.doesNotThrow(() => assertPlayableType("episode"));
  for (const bad of ["series", "season", "", undefined, "Episode"]) {
    assert.throws(() => assertPlayableType(bad), (e) => e.code === "UNSUPPORTED_CONTENT_TYPE", String(bad));
  }
});
