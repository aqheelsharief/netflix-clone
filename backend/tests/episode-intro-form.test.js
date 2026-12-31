import test from "node:test";
import assert from "node:assert/strict";
import { episodeUpdateSchema } from "../validators/series.schema.js";

test("episode edit accepts intro times sent by the multipart form as strings", () => {
  assert.deepEqual(episodeUpdateSchema.parse({ introStartSec: "5", introEndSec: "30" }), { introStartSec: 5, introEndSec: 30 });
  assert.deepEqual(episodeUpdateSchema.parse({ introStartSec: null, introEndSec: null }), { introStartSec: null, introEndSec: null });
  assert.equal(episodeUpdateSchema.safeParse({ introStartSec: "abc" }).success, false);
});
