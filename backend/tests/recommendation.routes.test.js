import test from "node:test";
import assert from "node:assert/strict";
import http from "http";
import express from "express";
process.env.JWT_SECRET = "j".repeat(40);
const { default: router } = await import("../routes/recommendation.routes.js");
const { getHome, getPage, getSimilar, search } = await import("../controllers/recommendation.controller.js");
const { default: protect } = await import("../middleware/auth.middleware.js");
const { withOwnedProfile } = await import("../middleware/ownedProfile.middleware.js");
const { default: noStore } = await import("../middleware/noStore.js");
const { recommendationLimiter } = await import("../middleware/rateLimit.middleware.js");
const { errorHandler } = await import("../middleware/error.middleware.js");

const routes = router.stack.filter((l) => l.route).map((l) => ({ path: l.route.path, methods: Object.keys(l.route.methods), last: l.route.stack.at(-1).handle }));

test("router-level chain is protect -> owned profile -> noStore -> limiter, before any route", () => {
  const first = router.stack.slice(0, 4).map((l) => l.handle);
  assert.deepEqual(first, [protect, withOwnedProfile, noStore, recommendationLimiter]);
  assert.equal(router.stack.slice(0, 4).every((l) => !l.route), true);
});

test("each static path is registered BEFORE the bare '/' and reaches its own handler", () => {
  assert.deepEqual(routes.map((r) => r.path), ["/home", "/search", "/similar/:id", "/"]);
  const handlerOf = Object.fromEntries(routes.map((r) => [r.path, r.last]));
  assert.equal(handlerOf["/home"], getHome);
  assert.equal(handlerOf["/search"], search);
  assert.equal(handlerOf["/similar/:id"], getSimilar);
  assert.equal(handlerOf["/"], getPage);
  for (const r of routes) assert.deepEqual(r.methods, ["get"]);
});

test("no token -> 401 on every path (nothing reaches a controller)", async () => {
  const app = express();
  app.use("/api/recommendations", router);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const { port } = server.address();
    for (const path of ["/home", "/", "/search?q=x", `/similar/${"a".repeat(24)}`]) {
      const status = await new Promise((resolve, reject) => http.get({ port, path: `/api/recommendations${path}` }, (res) => (res.resume(), resolve(res.statusCode))).on("error", reject));
      assert.equal(status, 401, path);
    }
  } finally {
    server.close();
  }
});
