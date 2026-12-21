import express from "express";
import { createWebhookHandler } from "../controllers/billingWebhookController.js";

/*
| The ONLY billing route that must see the raw request bytes (the signature is computed over them).
| app.js mounts this BEFORE cors() and express.json(). If express.json() ran first, the body would
| already be parsed and re-serialising it would never match the signature.
|
| Chain: webhookFailures limiter (counts only rejected calls) -> express.raw -> handler.
| No protect, no CORS, no cookies, no validate. The handler holds NO billing logic: it hands the raw bytes to
| webhookService.handle and translates the answer:
|   processed | duplicate | ignored | in_progress  -> 200 { received: true }   (identical body: no information leak)
|   bad signature / not a Buffer / empty          -> 400 WEBHOOK_SIGNATURE_INVALID
|   signed but malformed JSON                     -> 400 VALIDATION_ERROR
|   the service threw (event marked failed)       -> 500 generic, so the gateway retries (~24 h)
|   body over 1 MB                                -> 413 (from the parser)
| Why an event failed goes to the server log with the event id (done in the service), never into the response.
*/
export const WEBHOOK_PATH = "/api/billing/webhook";
export { createWebhookHandler };

const passThrough = (req, res, next) => next();

export const createWebhookMiddleware = ({ handleWebhook, limiter = passThrough } = {}) => [
  limiter,
  express.raw({ type: "application/json", limit: "1mb" }),
  createWebhookHandler({ handleWebhook }),
];
