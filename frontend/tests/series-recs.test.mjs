import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Source checks: these modules use the "@/" alias, which node --test cannot resolve.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("series are recognised from either marker and feedback sends the right type", () => {
  assert.match(read("lib/recToMovie.ts"), /item\.kind \?\? item\.contentType/);
  assert.match(read("hooks/useFeedback.ts"), /target\.kind \?\? "movie"/);
  assert.doesNotMatch(read("lib/api/feedbackApi.ts"), /contentType: "movie"/);
});

test("a series never opens the movie modal from search or My List", () => {
  for (const path of ["app/search/page.tsx", "app/my-list/page.tsx"]) {
    assert.match(read(path), /kind === "series"[^\n]*(\n\s*)?[^\n]*router\.push/, path);
  }
});
