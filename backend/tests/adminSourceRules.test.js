import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AuditLog from "../models/AuditLog.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sources = () =>
  ["config", "controllers", "middleware", "models", "routes", "services", "src", "utils", "scripts"]
    .flatMap((dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).map((f) => path.join(dir, f)))
    .filter((f) => /\.(js|mjs)$/.test(f))
    .map((f) => [f.replace(/\\/g, "/"), fs.readFileSync(path.join(root, f), "utf8")]);

test("no role string comparisons outside config/permissions.js", () => {
  const rule = /role\s*[!=]==?\s*["'](admin|support|superadmin)["']/;
  assert.deepEqual(sources().filter(([f, s]) => f !== "config/permissions.js" && rule.test(s)).map(([f]) => f), []);
});

test("only auditService writes audit rows", () => {
  const users = sources().filter(([, s]) => /models\/AuditLog\.js/.test(s)).map(([f]) => f).sort();
  // The migration only manages indexes.
  assert.deepEqual(users, ["scripts/migrate-task6.js", "services/auditService.js"]);
});

test("audit rows cannot be updated or deleted through the model", async () => {
  for (const run of [
    () => AuditLog.updateOne({}, { summary: "x" }),
    () => AuditLog.findOneAndUpdate({}, { summary: "x" }),
    () => AuditLog.deleteMany({}),
  ]) {
    await assert.rejects(run().exec(), /append-only/);
  }
});
