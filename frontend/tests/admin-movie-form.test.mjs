import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMovieForm, emptyMovieValues, validateMovie } from "../lib/admin/movieForm.ts";

const filled = { ...emptyMovieValues(), title: " T ", description: "d", year: "2026", rating: "PG", duration: "1h", poster: "p", backdrop: "b", genres: "Drama, , Action" };

test("the fields the server requires are checked first", () => {
  assert.deepEqual(Object.keys(validateMovie(emptyMovieValues())).sort(), ["backdrop", "description", "duration", "poster", "rating", "title"]);
  assert.deepEqual(validateMovie(filled), {});
  assert.ok(validateMovie({ ...filled, year: "26" }).year);
});

test("a new movie is sent as a draft; an edit never touches the published state", () => {
  const draft = buildMovieForm(filled, null, { draft: true });
  assert.equal(draft.get("isPublished"), "false");
  assert.equal(draft.get("title"), "T");
  assert.equal(draft.get("genres"), '["Drama","Action"]');
  assert.equal(buildMovieForm(filled, null).has("isPublished"), false);
});
