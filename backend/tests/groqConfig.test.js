import test from "node:test";
import assert from "node:assert/strict";

// config/groq.js loads .env via dotenv, which refills a DELETED variable (a developer's real key would
// leak into these tests). dotenv never overrides a variable that is already set, so pin it to "" instead.
process.env.GROQ_API_KEY = "";

test("config/groq.js imports without GROQ_API_KEY and getGroq() is null", async () => {
  const mod = await import("../config/groq.js");
  assert.equal(mod.getGroq(), null);
});

test("with a key, getGroq() builds one client with maxRetries 0 and the configured timeout", async () => {
  process.env.GROQ_API_KEY = "test-key";
  process.env.GROQ_TIMEOUT_MS = "4321";
  try {
    const { getGroq } = await import("../config/groq.js");
    const client = getGroq();
    assert.ok(client);
    assert.equal(client.maxRetries, 0);
    assert.equal(client.timeout, 4321);
    assert.equal(getGroq(), client); // created once
  } finally {
    process.env.GROQ_API_KEY = "";
    delete process.env.GROQ_TIMEOUT_MS;
  }
});
