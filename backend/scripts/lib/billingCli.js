/*
  Shared plumbing for the billing command-line scripts (doc 4, Stage 4).
  No script logic lives here: argument parsing, the production guard, and connect / run / disconnect / exit.
  Importing this file has no side effects except switching the background jobs off for this process.
*/
import path from "node:path";
import { fileURLToPath } from "node:url";

// Scripts never run the background jobs (D43).
process.env.BILLING_SCHEDULER_INTERVAL_MS = "0";

// True only when this file was started directly: `node scripts/x.js`, not when a test imports it.
export const isMain = (metaUrl) => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
  } catch {
    return false;
  }
};

/*
  spec: { flagName: { type: "string" | "boolean" | "int", default? } }   (flag names without the leading --)
  Returns { values, positionals, errors, help }. Unknown flags are errors (caller exits 1).
*/
export const parseFlags = (argv, spec) => {
  const values = {};
  const errors = [];
  const positionals = [];
  let help = false;
  for (const [name, def] of Object.entries(spec)) if (def.default !== undefined) values[name] = def.default;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const eq = body.indexOf("=");
    const name = eq === -1 ? body : body.slice(0, eq);
    const def = spec[name];
    if (!def) {
      errors.push(`Unknown flag --${name}`);
      continue;
    }
    if (def.type === "boolean") {
      values[name] = true;
      continue;
    }
    const raw = eq === -1 ? argv[++i] : body.slice(eq + 1);
    if (raw === undefined || (eq === -1 && String(raw).startsWith("--"))) {
      errors.push(`--${name} needs a value`);
      continue;
    }
    if (def.type === "int") {
      if (!/^\d+$/.test(raw)) errors.push(`--${name} must be a whole number`);
      else values[name] = Number(raw);
    } else {
      values[name] = raw;
    }
  }
  return { values, positionals, errors, help };
};

// Returns an error message, or null when it is fine to run.
export const productionBlock = ({ nodeEnv, allowProduction = false, refuseOutright = false }) => {
  if (nodeEnv !== "production") return null;
  if (refuseOutright) return "Refusing to run: this script fakes data and never runs with NODE_ENV=production.";
  if (!allowProduction) return "NODE_ENV is production. Pass --allow-production if you really mean it.";
  return null;
};

/*
  runCli({ name, usage, spec, main, refuseOutright, argv })
  main({ flags, positionals, log }) -> exit code (number) or undefined
  Always disconnects Mongo in a finally and exits explicitly (open handles hang Node on Windows).
*/
export const runCli = async ({ usage, spec, main, refuseOutright = false, needsDb = true, argv = process.argv.slice(2) }) => {
  const log = (line) => console.log(line);
  const parsed = parseFlags(argv, { "allow-production": { type: "boolean" }, ...spec });
  if (parsed.help) {
    log(usage);
    process.exit(0);
  }
  if (parsed.errors.length) {
    for (const e of parsed.errors) console.error(e);
    console.error(`\n${usage}`);
    process.exit(1);
  }

  await import("dotenv/config");
  const { env } = await import("../../config/env.js");
  const blocked = productionBlock({ nodeEnv: process.env.NODE_ENV, allowProduction: parsed.values["allow-production"], refuseOutright });
  if (blocked) {
    console.error(blocked);
    process.exit(1);
  }

  let mongoose = null;
  let code = 0;
  try {
    if (needsDb) {
      mongoose = (await import("mongoose")).default;
      await mongoose.connect(env.MONGO_URI);
    }
    code = (await main({ flags: parsed.values, positionals: parsed.positionals, log })) ?? 0;
  } catch (error) {
    console.error(`Failed: ${error?.message ?? error}`);
    code = 1;
  } finally {
    if (mongoose) await mongoose.disconnect().catch(() => {});
  }
  process.exit(code);
};
