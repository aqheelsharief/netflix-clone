// Feeds every admin serializer a document stuffed with secrets and fails if any of them comes out. Read-only.
import * as views from "../utils/serializers/admin.js";
import { findForbiddenKeys } from "../utils/forbiddenKeys.js";

const SECRET = "LEAKED-VALUE";
const keys = ["password", "passwordHash", "hash", "salt", "token", "jwt", "secret", "sid", "ip", "fingerprint", "signature", "cookie", "cvv", "videoUrl"];
const doc = { _id: "1", ...Object.fromEntries(keys.map((k) => [k, SECRET])) };

let leaks = 0;
for (const [name, view] of Object.entries(views)) {
  const out = view(doc);
  const found = findForbiddenKeys(out);
  if (found.length || JSON.stringify(out).includes(SECRET)) {
    leaks += 1;
    console.error(`${name} LEAKS ${found.join(", ") || "a secret value"}`);
  } else console.log(`${name}: ok`);
}
process.exitCode = leaks ? 1 : 0;
