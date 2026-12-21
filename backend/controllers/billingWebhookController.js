import HttpError from "../utils/HttpError.js";

/*
| POST /api/billing/webhook (controller part; the route file mounts it behind the raw-body parser).
| No billing logic: hands the raw bytes to webhookService.handle and translates the answer to HTTP.
|   processed | duplicate | ignored | in_progress  -> 200 { received: true }   (identical body: no information leak)
|   bad signature / not a Buffer / empty          -> 400 WEBHOOK_SIGNATURE_INVALID
|   signed but malformed JSON                     -> 400 VALIDATION_ERROR
|   the service threw (event marked failed)       -> 500 generic, so the gateway retries (~24 h)
| Never logs the raw body. Why an event failed goes to the server log with the event id (done in the service),
| never into the response.
*/
const OK = Object.freeze({ received: true });

export const createWebhookHandler = ({ handleWebhook } = {}) => async (req, res, next) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      throw new HttpError(400, "Invalid webhook request", "WEBHOOK_SIGNATURE_INVALID");
    }
    if (!handleWebhook) {
      return res.status(501).json({ success: false, message: "Not implemented yet", code: "NOT_IMPLEMENTED" });
    }

    let result;
    try {
      result = await handleWebhook({ rawBody: req.body, headers: req.headers });
    } catch (err) {
      if (err instanceof HttpError && err.status < 500) return next(err); // bad signature: standard error body
      // Anything else: the service already logged the event id and marked the row failed.
      return res.status(500).json({ success: false, message: "Webhook processing failed" });
    }

    if (result?.reason === "unparseable") {
      throw new HttpError(400, "Invalid webhook payload", "VALIDATION_ERROR");
    }
    return res.status(200).json(OK);
  } catch (err) {
    return next(err);
  }
};

