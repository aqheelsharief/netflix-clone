// Proves mechanically that every /api/admin route is guarded. No database: refused requests never reach a controller.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";

const { createAdminRouter } = await import("../routes/admin/index.js");
const { createAdminApiLimiters } = await import("../middleware/rateLimit.middleware.js");
const { HANDLERS } = await import("../controllers/admin/index.js");
const { errorHandler } = await import("../middleware/error.middleware.js");
const { can } = await import("../config/permissions.js");
const { ROLE_LIST, ADMIN_LIMITS } = await import("../config/constants.js");
const HttpError = (await import("../utils/HttpError.js")).default;

const auth = (req, res, next) => {
  const role = req.headers["x-role"];
  if (!role) throw new HttpError(401, "Not authorized", "UNAUTHENTICATED");
  req.user = { _id: (req.headers["x-user"] ?? role).toString(), role, email: `${role}@x.y` };
  next();
};
const reply = (name) => (req, res) => res.json({ success: true, handler: name });
const controllers = Object.fromEntries(HANDLERS.concat("getAdminMe", "getAdminHealth").map((n) => [n, reply(n)]));
const movies = { createMovie: reply("createMovie"), updateMovie: reply("updateMovie"), deleteMovie: reply("deleteMovie") };
const rows = [];
const denied = [];
const audit = { record: async (r) => rows.push(r), recordDenied: async (r) => denied.push(r) };

const build = (rate) => {
  const router = createAdminRouter({
    auth, controllers, movies, audit, uploadChain: [], limiters: createAdminApiLimiters({ ...ADMIN_LIMITS.RATE, ...rate }),
  });
  const app = express();
  app.use("/api/admin", router);
  app.use(errorHandler);
  return { app, router };
};

// Every route in the tree with the permissions of its guard.
const walk = (router, out = []) => {
  for (const layer of router.stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        const handlers = layer.route.stack.map((s) => s.handle);
        out.push({ method: method.toUpperCase(), path: layer.route.path, permission: handlers.find((h) => h.permission)?.permission, first: handlers[0] });
      }
    } else if (layer.handle.stack) walk(layer.handle, out);
  }
  return out;
};

// The route map: what each path needs. A new or removed route, or a changed permission, fails here.
const ROUTES = {
  "dashboard:read": ["GET /me", "GET /health"],
  "analytics:read": ["GET /analytics/summary", "GET /analytics/signups", "GET /analytics/viewing-trend", "GET /analytics/top-movies", "GET /analytics/top-series", "GET /analytics/top-episodes", "GET /analytics/watchlist", "GET /analytics/subscriptions", "GET /analytics/revenue", "GET /analytics/failed-payments", "GET /analytics/login-activity"],
  "analytics:read+exports:run": ["GET /analytics/views/export.csv"],
  "users:read": ["GET /users", "GET /users/:id", "GET /users/:id/profiles", "GET /login-activity"],
  "users:write": ["POST /users/bulk", "PATCH /users/:id/active", "PATCH /users/:id/note"],
  "users:role": ["PATCH /users/:id/role"],
  "sessions:read": ["GET /users/:id/sessions"],
  "sessions:revoke": ["POST /users/:id/logout", "DELETE /users/:id/sessions/:sessionRef"],
  "profiles:write": ["PATCH /profiles/:id", "PATCH /profiles/:id/active"],
  "billing:read": ["GET /users/:id/billing", "GET /subscriptions", "GET /payments"],
  "content:read": ["GET /movies", "GET /movies/:movieId", "GET /series", "GET /seasons", "GET /episodes"],
  "content:write": ["POST /movies", "PATCH /movies/:movieId", "PATCH /movies/:movieId/publish", "POST /content/bulk"],
  "content:delete": ["DELETE /movies/:movieId"],
  "plans:read": ["GET /plans"],
  "plans:write": ["PATCH /plans/:code", "PATCH /plans/:code/active"],
  "exports:run": ["GET /users/export.csv", "GET /movies/export.csv", "GET /series/export.csv", "GET /payments/export.csv"],
  "audit:read": ["GET /audit", "GET /audit/actions"],
  "audit:export": ["GET /audit/export.csv"],
};
const NEEDS = new Map(Object.entries(ROUTES).flatMap(([permissions, lines]) => lines.map((line) => [line, permissions.split("+")])));
const ALL = [...NEEDS.keys()];

const HEX = "a".repeat(24);
const concrete = (path) => path.replace(/:code/, "basic").replace(/:\w+/g, HEX);

let server, base, router;
before(async () => {
  const built = build({ ip: 100000, user: 100000, write: 100000, analytics: 100000, stepUp: 100000, exportPerHour: 100000, uploadPerHour: 100000 });
  router = built.router;
  server = http.createServer(built.app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/api/admin`;
});
after(() => server.close());

const call = async (method, path, { role, body, user, url = base } = {}) => {
  const res = await fetch(url + path, {
    method,
    headers: { ...(role ? { "x-role": role } : {}), ...(user ? { "x-user": user } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
};

test("every route has a permission guard, and it is the FIRST gate", () => {
  const routes = walk(router);
  for (const route of routes) {
    assert.ok(route.permission, `${route.method} ${route.path} has no requirePermission`);
    assert.ok(route.first.permission, `${route.method} ${route.path}: the permission check must run first`);
  }
  assert.equal(routes.length, ALL.length, "a route was added or removed: update ROUTES in this test");
  const guards = (list) => list.map(String).sort();
  assert.deepEqual(guards(routes.map((r) => `${r.method} ${r.permission}`)), guards(ALL.map((l) => `${l.split(" ")[0]} ${NEEDS.get(l)}`)));
});

test("there is no way to delete users or plans, or to change money and audit rows", () => {
  for (const line of ALL) {
    const [method, path] = line.split(" ");
    if (method === "GET") continue;
    assert.ok(!/^\/(payments|subscriptions|audit)/.test(path), line);
    assert.ok(!(method === "DELETE" && /^\/(plans|users\/:id$)/.test(path)), line);
    assert.notEqual(line, "POST /plans");
  }
});

test("no token 401, normal user 403, staff without the permission 403 naming it", async () => {
  for (const line of ALL) {
    const [method, path] = line.split(" ");
    const url = concrete(path);
    assert.equal((await call(method, url)).status, 401, `${line} anonymous`);
    assert.equal((await call(method, url, { role: "user" })).status, 403, `${line} user`);
    const needed = NEEDS.get(line);
    for (const role of ROLE_LIST.filter((r) => r !== "user")) {
      const allowed = needed.every((p) => can(role, p));
      const res = await call(method, url, { role, body: method === "GET" ? undefined : {} });
      if (allowed) assert.ok(![401, 403].includes(res.status), `${line} ${role} should pass the gate, got ${res.status}`);
      else {
        assert.equal(res.status, 403, `${line} ${role}`);
        assert.ok(needed.includes(res.body.required), `${line} ${role} required`);
      }
    }
  }
  assert.ok(denied.some((d) => d.required === "staff"));
});

test("support cannot write; a refused caller never sees validation details", async () => {
  const res = await call("PATCH", `/users/${HEX}/active`, { role: "support", body: { nonsense: 1 } });
  assert.equal(res.status, 403);
  assert.equal(res.body.fields, undefined);
});

test("export paths are not read as ids; unknown admin paths are a JSON 404", async () => {
  assert.equal((await call("GET", "/users/export.csv", { role: "admin" })).body.handler, "exportUsers");
  assert.equal((await call("GET", "/movies/export.csv", { role: "admin" })).body.handler, "exportMovies");
  const nope = await call("GET", "/nope", { role: "admin" });
  assert.deepEqual([nope.status, nope.body.code], [404, "NOT_FOUND"]);
  assert.equal((await call("GET", "/nope")).status, 401);
});

test("every response, refusals included, is no-store", async () => {
  for (const [path, role] of [["/me", "admin"], ["/me", undefined], ["/me", "user"], ["/nope", "admin"]]) {
    assert.match((await call("GET", path, { role })).headers.get("cache-control"), /no-store/);
  }
});

test("bad ids, unknown keys and dangerous bodies are 400", async () => {
  const bad = async (method, path, body, code = "VALIDATION_ERROR") => {
    const res = await call(method, path, { role: "superadmin", body });
    assert.deepEqual([res.status, res.body.code], [400, code], `${method} ${path} ${JSON.stringify(body)?.slice(0, 80)}`);
    return res.body;
  };
  assert.ok((await bad("GET", "/users/123")).fields.id);
  await bad("PATCH", `/users/${HEX}/active`, { isActive: false, role: "superadmin" });
  await bad("PATCH", `/users/${HEX}/active`, { isActive: "false" });
  await bad("PATCH", `/users/${HEX}/role`, { role: "superadmin", password: "x" });
  await bad("PATCH", `/users/${HEX}/note`, { note: "x".repeat(501) });
  await bad("PATCH", `/profiles/${HEX}`, {});
  await bad("PATCH", "/plans/basic", { rank: 5 });
  await bad("PATCH", "/plans/basic", { pricePaise: 10.5 });
  await bad("PATCH", "/plans/gold", { name: "Gold" });
  await bad("POST", "/content/bulk", { type: "movie", action: "delete", ids: [HEX] });
  await bad("POST", "/content/bulk", { type: "movie", action: "publish", ids: [HEX, HEX] });
  await bad("POST", "/content/bulk", { type: "movie", action: "publish", ids: Array.from({ length: 101 }, (_, i) => String(i).padStart(24, "0")) }, "BULK_TOO_MANY");
  await bad("GET", "/users?role[$ne]=user");
  await bad("GET", "/users?password=1");
  await bad("GET", "/analytics/summary?from=2026-01-01");
  await bad("PATCH", `/users/${HEX}/note`, "{broken");
});

test("content writes are audited once, only when they succeed", async () => {
  rows.length = 0;
  await call("DELETE", `/movies/${HEX}`, { role: "admin" });
  await call("DELETE", `/movies/${HEX}`, { role: "support" });
  await call("DELETE", "/movies/123", { role: "admin" });
  await call("GET", `/users/${HEX}`, { role: "support" });
  await call("PATCH", `/users/${HEX}/note`, { role: "admin", body: { note: "x" } }); // the service audits this one
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(rows.map((r) => r.action), ["movie.delete", "user.view"]);
});

test("limits are per user and answer 429 with retryAfterSec", async () => {
  const limited = build({ write: 3, exportPerHour: 2, stepUp: 1 });
  const s = http.createServer(limited.app);
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${s.address().port}/api/admin`;
  try {
    const write = (user) => call("POST", `/users/${HEX}/logout`, { role: "admin", user, url });
    for (let i = 0; i < 3; i += 1) assert.equal((await write("one")).status, 200);
    const blocked = await write("one");
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, "RATE_LIMITED");
    assert.ok(blocked.body.retryAfterSec > 0);
    assert.equal((await write("two")).status, 200);
    for (let i = 0; i < 2; i += 1) await call("GET", "/users/export.csv", { role: "admin", user: "three", url });
    assert.equal((await call("GET", "/users/export.csv", { role: "admin", user: "three", url })).status, 429);
    const step = () => call("PATCH", `/users/${HEX}/role`, { role: "superadmin", user: "four", url, body: { role: "support", password: "p" } });
    await step();
    assert.equal((await step()).status, 429);
  } finally {
    s.close();
  }
});

test("the real app mounts the admin router and refuses anonymous callers", async () => {
  const { default: app } = await import("../src/app.js");
  const s = http.createServer(app);
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/api/admin/me`);
    assert.equal(res.status, 401);
    assert.match(res.headers.get("cache-control"), /no-store/);
    assert.equal(res.headers.get("cross-origin-resource-policy"), "cross-origin");
  } finally {
    s.close();
  }
});
