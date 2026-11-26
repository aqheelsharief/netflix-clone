import test from "node:test";
import assert from "node:assert/strict";
import { buildRows } from "../services/recommendation/scoring.js";

// 30 ranked titles, best first. Ids i00..i29. Genres decide which row a title can join.
const item = (n, genres, cast = []) => ({
  movie: { _id: `i${String(n).padStart(2, "0")}`, title: `Title ${n}`, genres, cast },
  score: Math.round((1 - n / 100) * 1e6) / 1e6,
  matchPct: 99 - n,
  reason: undefined,
});
const ids = (entries) => entries.map((e) => e.id);
const allIds = ({ rows, topPicks }) => [...rows.flatMap((r) => ids(r.entries)), ...ids(topPicks)];

const seedA = { _id: "seedA", title: "Seed A", genres: ["a"], cast: [] };
const seedB = { _id: "seedB", title: "Seed B", genres: ["b"], cast: [] };

const make = () => {
  const ranked = [];
  for (let n = 0; n < 30; n++) {
    // positions 20..29: 22-26 are genre "a" (5 titles), 27-29 are genre "b" (3 titles), 20-21 are "z"
    const genres = n >= 22 && n <= 26 ? ["a"] : n >= 27 ? ["b"] : ["z"];
    ranked.push(item(n, genres));
  }
  return ranked;
};

test("Top Picks starts with ranked[0..19]; 'Because you watched' comes from ranked[20..]", () => {
  const ranked = make();
  const out = buildRows({ ranked, seeds: { watched: seedA, liked: null } });
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].key, "because_watched_seedA");
  assert.deepEqual(out.rows[0].seed, { id: "seedA", title: "Seed A" });
  assert.deepEqual(ids(out.rows[0].entries).sort(), ["i22", "i23", "i24", "i25", "i26"]);
  assert.deepEqual(ids(out.topPicks).slice(0, 20), ranked.slice(0, 20).map((r) => r.movie._id));
});

test("every id appears exactly once across rows and topPicks", () => {
  const ranked = make();
  // make the "liked" seed match 'b' titles; only 3 exist, so that row is skipped -> still no duplicates
  for (const seeds of [{ watched: seedA, liked: seedB }, { watched: seedA, liked: null }, {}, { watched: null, liked: seedB }]) {
    const out = buildRows({ ranked, seeds });
    const all = allIds(out);
    assert.equal(all.length, 30);
    assert.equal(new Set(all).size, 30);
  }
});

test("a row with fewer than 4 titles is skipped and its titles stay in Top Picks", () => {
  const out = buildRows({ ranked: make(), seeds: { watched: null, liked: seedB } }); // only i27..i29 match
  assert.equal(out.rows.length, 0);
  assert.ok(ids(out.topPicks).includes("i27"));
});

test("second row only uses what the first row left over", () => {
  const ranked = make();
  for (let n = 27; n < 30; n++) ranked.push(item(n + 10, ["b"])); // 3 more "b" titles -> 6 in total
  const two = { _id: "seedAB", title: "Seed AB", genres: ["a", "b"], cast: [] };
  const out = buildRows({ ranked, seeds: { watched: seedA, liked: two } });
  assert.equal(out.rows.length, 2);
  const first = new Set(ids(out.rows[0].entries));
  for (const id of ids(out.rows[1].entries)) assert.equal(first.has(id), false);
  assert.equal(new Set(allIds(out)).size, ranked.length);
});

test("row order: 0.6*similarity + 0.4*score; row size is capped at 15; the seed never appears in its own row", () => {
  const ranked = [];
  for (let n = 0; n < 20; n++) ranked.push(item(n, ["z"]));
  for (let n = 20; n < 45; n++) ranked.push(item(n, ["a"])); // 25 similar titles
  const sameAsSeed = { ...ranked[30], movie: { ...ranked[30].movie, _id: "seedA" } };
  ranked[30] = sameAsSeed;
  const out = buildRows({ ranked, seeds: { watched: seedA } });
  assert.equal(out.rows[0].entries.length, 15);
  assert.equal(ids(out.rows[0].entries).includes("seedA"), false);
  // all have the same similarity, so the better score wins: i20 first
  assert.equal(out.rows[0].entries[0].id, "i20");
  assert.equal(out.rows[0].entries[1].id, "i21");
});

test("cast overlap alone also makes a title similar", () => {
  const ranked = [];
  for (let n = 0; n < 20; n++) ranked.push(item(n, ["z"]));
  for (let n = 20; n < 26; n++) ranked.push(item(n, ["q"], ["Ann"]));
  const seed = { _id: "s", title: "S", genres: ["other"], cast: ["Ann"] };
  const out = buildRows({ ranked, seeds: { watched: seed } });
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].entries.length, 6);
});

test("entries carry contentType and the display fields, nothing else", () => {
  const out = buildRows({ ranked: make().slice(0, 3), seeds: {} });
  assert.deepEqual(Object.keys(out.topPicks[0]).sort(), ["contentType", "id", "matchPct", "reason", "score"]);
  assert.equal(out.topPicks[0].contentType, "movie");
});

test("empty input: no rows, no topPicks", () => {
  assert.deepEqual(buildRows({ ranked: [], seeds: { watched: seedA, liked: seedB } }), { rows: [], topPicks: [] });
});
