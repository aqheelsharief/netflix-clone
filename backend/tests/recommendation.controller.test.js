import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);
const { createRecommendationController } = await import("../controllers/recommendation.controller.js");
const { default: HttpError } = await import("../utils/HttpError.js");
import { captureLogger, ADULT } from "./recFixtures.js";

const makeService = (over = {}) => {
  const calls = [];
  const rec = (name, result) => async (...args) => {
    calls.push([name, ...args]);
    return typeof result === "function" ? result(...args) : result;
  };
  return {
    calls,
    getHome: rec("getHome", over.getHome ?? { snapshotId: "s1", source: "ai", generatedAt: "t", rows: [{ key: "top_picks", title: "x", items: [{ id: "1" }] }], nextPage: 1 }),
    getPage: rec("getPage", over.getPage ?? { snapshotId: "s1", page: 1, items: [{ id: "2" }], hasMore: false }),
    getSimilar: rec("getSimilar", over.getSimilar ?? { seedId: "9", items: [] }),
    search: rec("search", over.search ?? { query: "q", source: "text", items: [{ id: "3" }] }),
  };
};
const setup = (over) => {
  const service = makeService(over);
  const logger = captureLogger();
  const controller = createRecommendationController({ service, logger, clock: () => 0 });
  return { service, logger, ...controller };
};
const run = async (handler, req) => {
  let body;
  await handler({ profile: ADULT, ...req }, { json: (b) => (body = b) });
  return body;
};

test("home: passes req.profile to the service and returns the result untouched", async () => {
  const { getHome, service } = setup();
  const body = await run(getHome, { validated: { query: {} } });
  assert.equal(service.calls[0][1], ADULT);
  assert.equal(body.snapshotId, "s1");
  assert.equal(body.rows[0].items[0].id, "1");
});

test("home logs one [rec] line with counts and the cache flag, never the profile name", async () => {
  const hit = Object.defineProperty({ snapshotId: "s", source: "heuristic", generatedAt: "t", rows: [{ key: "top_picks", title: "t", items: [1, 2] }], nextPage: null }, "cacheHit", { value: true, enumerable: false });
  const { getHome, logger } = setup({ getHome: hit });
  await run(getHome, { validated: { query: {} } });
  assert.equal(logger.lines.length, 1);
  assert.match(logger.lines[0], /^\[rec\] home profile=\S+ source=heuristic rows=1 items=2 cacheHit=true ms=\d+$/);
  assert.equal(logger.lines[0].includes(ADULT.name), false);
});

test("page: passes validated snapshotId, page, limit; reset is passed through unchanged", async () => {
  const reset = { reset: true, snapshotId: "new", source: "heuristic", generatedAt: "t", rows: [], nextPage: null };
  const { getPage, service } = setup({ getPage: reset });
  const body = await run(getPage, { validated: { query: { snapshotId: "oldoldold", page: 2, limit: 10 } } });
  assert.deepEqual(service.calls[0].slice(2), [{ snapshotId: "oldoldold", page: 2, limit: 10 }]);
  assert.deepEqual(body, reset);
});

test("page without snapshotId = page 1 of the live snapshot; no `movies` alias", async () => {
  const { getPage, service } = setup();
  const body = await run(getPage, { validated: { query: { page: 1, limit: 20 } } });
  assert.equal(service.calls[0][2].snapshotId, undefined);
  assert.equal("movies" in body, false);
  // with a snapshotId the body is exactly the service result (no alias)
  const withId = await run(getPage, { validated: { query: { snapshotId: "s1s1s1s1", page: 1, limit: 20 } } });
  assert.equal("movies" in withId, false);
});

test("similar: id and limit reach the service, result untouched", async () => {
  const { getSimilar, service } = setup();
  const body = await run(getSimilar, { validated: { params: { id: "a".repeat(24) }, query: { limit: 5 } } });
  assert.deepEqual(service.calls[0].slice(2), ["a".repeat(24), 5]);
  assert.deepEqual(body, { seedId: "9", items: [] });
});

test("service HttpErrors propagate with their status and code", async () => {
  const { getSimilar } = setup({
    getSimilar: () => {
      throw new HttpError(403, "This title is not available on this profile", "CONTENT_RESTRICTED");
    },
  });
  await assert.rejects(run(getSimilar, { validated: { params: { id: "a".repeat(24) }, query: { limit: 5 } } }), { status: 403, code: "CONTENT_RESTRICTED" });
});

test("search: logs only the query LENGTH; no `movies` alias", async () => {
  const { search, logger } = setup();
  const body = await run(search, { validated: { query: { q: "space heist", limit: 20 } } });
  assert.equal("movies" in body, false);
  assert.match(logger.lines[0], /qLen=11/);
  assert.equal(logger.lines[0].includes("space"), false);
});
