import test from "node:test";
import assert from "node:assert/strict";
import Series from "../models/Series.js";
import Season from "../models/Season.js";
import Episode from "../models/Episode.js";
import PlaybackProgress from "../models/PlaybackProgress.js";
import Watchlist from "../models/Watchlist.js";

const oid = () => "507f1f77bcf86cd799439011";
const okSeries = () => ({
  title: "Alpha", description: "d", poster: "https://a.com/p.jpg", backdrop: "https://a.com/b.jpg",
  releaseYear: 2020, maturityRating: "13+",
});
const okEpisode = (extra = {}) => ({
  series: oid(), season: oid(), seasonNumber: 1, episodeNumber: 1, title: "Pilot", durationSec: 1200,
  thumbnail: "https://a.com/t.jpg", videoUrl: "/uploads/videos/video-123e4567-e89b-12d3-a456-426614174000.mp4", ...extra,
});
const errorsOf = async (doc) => {
  try { await doc.validate(); return {}; } catch (e) { return e.errors ?? {}; }
};

test("Series: valid doc passes; drafts by default", async () => {
  const doc = new Series(okSeries());
  assert.deepEqual(await errorsOf(doc), {});
  assert.equal(doc.isPublished, false);
  assert.equal(doc.status, "ongoing");
  assert.equal(doc.language, "English");
});

test("Series: required fields, ranges and URLs", async () => {
  const e1 = await errorsOf(new Series({}));
  for (const f of ["title", "description", "poster", "backdrop", "releaseYear"]) assert.ok(e1[f], f);
  assert.ok((await errorsOf(new Series({ ...okSeries(), releaseYear: 1800 }))).releaseYear);
  assert.ok((await errorsOf(new Series({ ...okSeries(), releaseYear: 2020.5 }))).releaseYear);
  assert.ok((await errorsOf(new Series({ ...okSeries(), releaseYear: new Date().getFullYear() + 5 }))).releaseYear);
  assert.ok((await errorsOf(new Series({ ...okSeries(), poster: "javascript:alert(1)" }))).poster);
  assert.ok((await errorsOf(new Series({ ...okSeries(), backdrop: "/local/b.jpg" }))).backdrop);
  assert.ok((await errorsOf(new Series({ ...okSeries(), trailerUrl: "data:x" }))).trailerUrl);
  assert.ok((await errorsOf(new Series({ ...okSeries(), maturityRating: "PG" }))).maturityRating);
  assert.ok((await errorsOf(new Series({ ...okSeries(), status: "cancelled" }))).status);
  assert.ok((await errorsOf(new Series({ ...okSeries(), match: 101 }))).match);
  assert.ok((await errorsOf(new Series({ ...okSeries(), title: "x".repeat(121) }))).title);
  assert.ok((await errorsOf(new Series({ ...okSeries(), description: "x".repeat(501) }))).description);
});

test("Series: genre/cast cleanup (trim, case-insensitive dedupe) and limits", async () => {
  const doc = new Series({ ...okSeries(), genres: [" Drama", "drama", "DRAMA ", "Sci-Fi", ""], cast: ["A B", "a b", " C "] });
  assert.deepEqual(await errorsOf(doc), {});
  assert.deepEqual([...doc.genres], ["Drama", "Sci-Fi"]);
  assert.deepEqual([...doc.cast], ["A B", "C"]);
  const many = new Series({ ...okSeries(), genres: Array.from({ length: 9 }, (_, i) => `g${i}`) });
  assert.ok((await errorsOf(many)).genres);
});

test("Series: publishedAt is set the first time and never cleared", async () => {
  const doc = new Series({ ...okSeries(), isPublished: true });
  await doc.validate();
  assert.ok(doc.publishedAt instanceof Date);
  const first = doc.publishedAt;
  doc.isPublished = false;
  await doc.validate();
  assert.equal(doc.publishedAt, first);
  assert.equal(new Series(okSeries()).publishedAt, null);
});

test("Season: number 1..99 integer, drafts by default", async () => {
  const base = { series: oid() };
  assert.deepEqual(await errorsOf(new Season({ ...base, seasonNumber: 1 })), {});
  for (const n of [0, 100, 1.5, undefined]) assert.ok((await errorsOf(new Season({ ...base, seasonNumber: n }))).seasonNumber, String(n));
  assert.equal(new Season({ ...base, seasonNumber: 1 }).isPublished, false);
  assert.ok((await errorsOf(new Season({ ...base, seasonNumber: 1, poster: "javascript:1" }))).poster);
});

test("Episode: valid, required fields, ranges", async () => {
  assert.deepEqual(await errorsOf(new Episode(okEpisode())), {});
  const e = await errorsOf(new Episode({}));
  for (const f of ["series", "season", "seasonNumber", "episodeNumber", "title", "durationSec", "thumbnail", "videoUrl"]) assert.ok(e[f], f);
  assert.ok((await errorsOf(new Episode(okEpisode({ episodeNumber: 1000 })))).episodeNumber);
  assert.ok((await errorsOf(new Episode(okEpisode({ episodeNumber: 0 })))).episodeNumber);
  assert.ok((await errorsOf(new Episode(okEpisode({ durationSec: 0 })))).durationSec);
  assert.ok((await errorsOf(new Episode(okEpisode({ durationSec: 86401 })))).durationSec);
  assert.ok((await errorsOf(new Episode(okEpisode({ thumbnail: "javascript:1" })))).thumbnail);
  assert.equal(new Episode(okEpisode()).isPublished, false);
});

test("Episode: videoUrl must be an uploaded path (no traversal, no external URL)", async () => {
  for (const bad of [
    "https://evil.com/a.mp4", "/uploads/videos/../../etc/passwd", "/uploads/videos/video-abc.mp4",
    "/uploads/videos/video-123e4567-e89b-12d3-a456-426614174000.exe", "/etc/passwd", "uploads/videos/x.mp4",
  ]) {
    assert.ok((await errorsOf(new Episode(okEpisode({ videoUrl: bad })))).videoUrl, bad);
  }
  for (const ext of ["mp4", "webm", "mov", "mkv", "mpeg"]) {
    assert.deepEqual(await errorsOf(new Episode(okEpisode({ videoUrl: `/uploads/videos/video-123e4567-e89b-12d3-a456-426614174000.${ext}` }))), {});
  }
});

test("Episode: intro window rules", async () => {
  assert.deepEqual(await errorsOf(new Episode(okEpisode({ introStartSec: 5, introEndSec: 20 }))), {});
  assert.deepEqual(await errorsOf(new Episode(okEpisode())), {}); // both empty is fine
  assert.deepEqual(await errorsOf(new Episode(okEpisode({ introStartSec: 0, introEndSec: 1200 }))), {}); // end == duration is ok
  for (const intro of [
    { introStartSec: 5 }, { introEndSec: 20 }, // only one set
    { introStartSec: 20, introEndSec: 5 }, { introStartSec: 10, introEndSec: 10 }, // end not after start
    { introStartSec: 5, introEndSec: 1300 }, // past the end of the episode
  ]) {
    assert.ok((await errorsOf(new Episode(okEpisode(intro)))).introEndSec, JSON.stringify(intro));
  }
  assert.ok((await errorsOf(new Episode(okEpisode({ introStartSec: -1, introEndSec: 5 })))).introStartSec);
});

const hasUnique = (model, keys, extra = {}) =>
  model.schema.indexes().some(([fields, options]) =>
    JSON.stringify(fields) === JSON.stringify(keys) && options?.unique === true &&
    Object.entries(extra).every(([k, v]) => JSON.stringify(options[k]) === JSON.stringify(v)));

test("unique indexes are still declared (a future edit cannot silently drop them)", () => {
  assert.ok(hasUnique(Series, { title: 1, releaseYear: 1 }, { collation: { locale: "en", strength: 2 } }), "series title+year");
  assert.ok(hasUnique(Season, { series: 1, seasonNumber: 1 }), "season");
  assert.ok(hasUnique(Episode, { season: 1, episodeNumber: 1 }), "episode");
  assert.ok(hasUnique(Watchlist, { profile: 1, movie: 1 }, { partialFilterExpression: { movie: { $type: "objectId" } } }), "watchlist movie");
  assert.ok(hasUnique(Watchlist, { profile: 1, series: 1 }, { partialFilterExpression: { series: { $type: "objectId" } } }), "watchlist series");
  // the old plain unique (profile, movie) index must be gone from the schema
  assert.equal(
    Watchlist.schema.indexes().some(([f, o]) => JSON.stringify(f) === '{"profile":1,"movie":1}' && o?.unique && !o.partialFilterExpression),
    false,
  );
  assert.ok(PlaybackProgress.schema.indexes().some(([f, o]) =>
    JSON.stringify(f) === '{"profile":1,"series":1,"lastPlayedAt":-1}' && o?.partialFilterExpression?.series?.$type === "objectId"));
  // Task 2's unique key is untouched
  assert.ok(hasUnique(PlaybackProgress, { profile: 1, contentType: 1, contentId: 1 }));
  // exactly one text index per collection
  assert.equal(Series.schema.indexes().filter(([f]) => Object.values(f).includes("text")).length, 1);
});

test("PlaybackProgress hook: episode row needs series, others must not have one", async () => {
  const base = { user: oid(), profile: oid(), contentId: oid(), positionSec: 30, durationSec: 100, percent: 30, lastPlayedAt: new Date() };
  assert.ok((await errorsOf(new PlaybackProgress({ ...base, contentType: "episode" }))).series);
  assert.deepEqual(await errorsOf(new PlaybackProgress({ ...base, contentType: "episode", series: oid() })), {});
  assert.deepEqual(await errorsOf(new PlaybackProgress({ ...base, contentType: "movie" })), {});
  assert.ok((await errorsOf(new PlaybackProgress({ ...base, contentType: "movie", series: oid() }))).series);
});

test("Watchlist hook: exactly one of movie / series", async () => {
  const p = oid();
  assert.deepEqual(await errorsOf(new Watchlist({ profile: p, movie: oid() })), {});
  assert.deepEqual(await errorsOf(new Watchlist({ profile: p, series: oid() })), {});
  assert.ok((await errorsOf(new Watchlist({ profile: p }))).movie);
  assert.ok((await errorsOf(new Watchlist({ profile: p, movie: oid(), series: oid() }))).movie);
});
