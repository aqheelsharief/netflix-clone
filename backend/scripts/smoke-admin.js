// Calls every admin GET as each role against a RUNNING server and prints what came back.
// Needs the accounts from: DEMO_PASSWORD=... npm run seed:admin-demo
//   DEMO_PASSWORD=... npm run smoke:admin          (API=http://localhost:5000/api to change the target)
import "dotenv/config";

const API = process.env.API ?? `http://localhost:${process.env.PORT ?? 5000}/api`;
const PATHS = [
  "/me", "/health",
  ...["summary", "signups", "viewing-trend", "top-movies", "top-series", "top-episodes", "watchlist", "subscriptions",
    "revenue", "failed-payments", "login-activity"].map((p) => `/analytics/${p}`),
  "/analytics/views/export.csv", "/users", "/users/export.csv", "/movies", "/movies/export.csv", "/series", "/series/export.csv",
  "/plans", "/subscriptions", "/payments", "/payments/export.csv", "/login-activity", "/audit", "/audit/actions", "/audit/export.csv",
];

const call = async (path, token) => {
  const res = await fetch(`${API}/admin${path}`, { headers: { authorization: `Bearer ${token}` } });
  await res.arrayBuffer();
  return res.status;
};
const login = async (email, password) => {
  const res = await fetch(`${API}/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
  });
  const { token } = await res.json();
  if (!token) throw new Error(`login failed for ${email} (HTTP ${res.status}). Seed with the same DEMO_PASSWORD first.`);
  return token;
};

try {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run with NODE_ENV=production");
  const password = process.env.DEMO_PASSWORD;
  if (!password) throw new Error("Set DEMO_PASSWORD");
  let broken = 0;
  for (const role of ["user", "support", "admin", "super"]) {
    const token = await login(`demo-${role}@demo.local`, password);
    console.log(`\n== ${role}`);
    for (const path of PATHS) {
      const status = await call(path, token);
      const ok = role === "user" ? status === 403 : [200, 403, 429].includes(status); // 429 = export quota already used this hour
      if (!ok) broken += 1;
      console.log(`${ok ? "  " : "!!"} ${status} ${path}`);
    }
  }
  console.log(broken ? `\n${broken} unexpected responses` : "\nAll responses as expected (200 or 403)");
  process.exitCode = broken ? 1 : 0;
} catch (error) {
  console.error("smoke-admin failed:", error.message);
  process.exitCode = 1;
}
