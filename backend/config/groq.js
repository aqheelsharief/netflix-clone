import "dotenv/config";
import Groq from "groq-sdk";
import { env } from "./env.js";

// The client is created on first use, never at import time, so the server and the tests
// boot without a key. No key = null = "AI unavailable" (callers fall back to heuristics).
let client = null;
export const getGroq = () => {
  if (!env.GROQ_API_KEY) return null;
  // maxRetries 0: a hidden SDK retry would double the wait on the home page (decision 17).
  client ??= new Groq({ apiKey: env.GROQ_API_KEY, timeout: env.GROQ_TIMEOUT_MS, maxRetries: 0 });
  return client;
};
