import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const pkg = JSON.parse(read("package.json"));
const example = read(".env.example");
const readme = read("docs/t4-readme-section.md");

const BILLING_VARS = ["PAYMENT_MODE", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "SIMULATED_WEBHOOK_SECRET", "SIMULATED_AUTO_RENEW", "BILLING_GRACE_DAYS", "LEASE_TTL_SECONDS", "LEASE_HEARTBEAT_SECONDS", "BILLING_SCHEDULER_INTERVAL_MS", "RECONCILE_INTERVAL_HOURS", "BILLING_CURRENCY"];

test(".env.example has every billing variable, each with a comment line above it", () => {
  const lines = example.split(/\r?\n/);
  for (const name of BILLING_VARS) {
    const i = lines.findIndex((l) => l.startsWith(`${name}=`));
    assert.ok(i > 0, `${name} missing`);
    assert.match(lines[i - 1], /^#/, `${name} has no comment above it`);
  }
});

test(".env.example holds no real-looking secret and the Razorpay key id placeholder is a test key", () => {
  assert.match(example, /^RAZORPAY_KEY_ID=rzp_test_x+$/m);
  assert.ok(!/rzp_live_/.test(example));
  assert.ok(!/rzp_test_[A-Za-z0-9]*[0-9][A-Za-z0-9]{8,}/.test(example), "key id looks real");
  assert.ok(!/^(JWT_SECRET|SECURITY_TOKEN_SECRET|STREAM_TOKEN_SECRET|GROQ_API_KEY)=.+/m.test(example), "app secrets must stay empty");
});

test("the example file, copied as-is plus the three app secrets, passes validateEnv in simulated mode", () => {
  const vars = Object.fromEntries(example.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const env = { PATH: process.env.PATH, ...vars, JWT_SECRET: "a".repeat(40), SECURITY_TOKEN_SECRET: "b".repeat(40), STREAM_TOKEN_SECRET: "c".repeat(40), NODE_ENV: "development" };
  const r = spawnSync(process.execPath, ["-e", `import("./config/env.js").then(m => { m.validateEnv(); console.log("ok"); })`], { cwd: fileURLToPath(new URL("..", import.meta.url)), env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /ok/);
});

test("a live Razorpay key refuses to boot", () => {
  const env = { PATH: process.env.PATH, PAYMENT_MODE: "razorpay", RAZORPAY_KEY_ID: "rzp_live_abcdefgh123456", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w", JWT_SECRET: "a".repeat(40), SECURITY_TOKEN_SECRET: "b".repeat(40), STREAM_TOKEN_SECRET: "c".repeat(40) };
  const r = spawnSync(process.execPath, ["-e", `import("./config/env.js").then(m => { m.validateEnv(); console.log("booted"); })`], { cwd: fileURLToPath(new URL("..", import.meta.url)), env, encoding: "utf8" });
  assert.equal(r.error, undefined, "child process did not start");
  assert.notEqual(r.status, 0);
  assert.ok(!/booted/.test(r.stdout));
  assert.ok(!/rzp_live_abcdefgh123456/.test(r.stdout + r.stderr), "the key must not be echoed");
});

test("every npm command named in the README section exists, and every billing script is documented", () => {
  const used = [...readme.matchAll(/npm run ([a-z:-]+)/g)].map((m) => m[1]);
  for (const name of new Set(used)) assert.ok(pkg.scripts[name], `README mentions npm run ${name} which does not exist`);
  for (const name of Object.keys(pkg.scripts).filter((n) => n.startsWith("billing:"))) assert.ok(readme.includes(`npm run ${name}`), `${name} is not in the README`);
  assert.equal(pkg.scripts.test, "node --test tests/*.test.js");
});

test("README section has the required parts in order and the honest limits", () => {
  const order = ["What it is", "Quick start", "Razorpay Test Mode", "How it works", "Plans", "Honest limits", "Scripts", "Troubleshooting"];
  let at = -1;
  for (const part of order) {
    const i = readme.search(new RegExp(part === "What it is" ? "\\*\\*What it is" : `###? ${part}`));
    assert.ok(i > at, `${part} missing or out of order`);
    at = i;
  }
  for (const phrase of ["pre-made renditions", "one server instance", "in memory", "not tax invoices"]) assert.ok(readme.includes(phrase), phrase);
});

test("docs/BILLING.md lists D1 to D47 and the seed prices match config/plans.js", async () => {
  const doc = read("docs/BILLING.md");
  for (let n = 1; n <= 47; n += 1) assert.ok(new RegExp(`^\\| D${n} \\|`, "m").test(doc), `D${n} missing`);
  const { PLAN_SEED } = await import("../config/plans.js");
  for (const p of PLAN_SEED) assert.ok(doc.includes(`| ${p.pricePaise / 100} |`), `${p.code} price`);
  assert.ok(readme.includes("Rs 149") && readme.includes("Rs 299") && readme.includes("Rs 499"));
});
