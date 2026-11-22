// Throw this from any controller: throw new HttpError(404, "Movie not found", "NOT_FOUND")
// The central error handler turns it into { success:false, message, code, ...extra }.
// `code` is what the frontend switches on; `extra` is merged into the JSON body
// (e.g. { retryAfterSec } for lockouts, { fields } for validation errors).
export default class HttpError extends Error {
  constructor(status, message, code = undefined, extra = undefined) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
