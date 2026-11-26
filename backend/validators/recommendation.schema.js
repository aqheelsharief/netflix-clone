import { z } from "zod";

// All schemas are strict: unknown fields are rejected, so nobody can smuggle `profile` or `user`
// into a request. profileId travels in the query string and is already checked by the guard.
const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "Invalid id");
const contentType = z.enum(["movie", "series", "episode"]); // the controller rejects non-movie

export const FEEDBACK_ACTIONS = Object.freeze([
  "not_interested",
  "more_like_this",
  "already_watched",
  "clear_sentiment",
  "clear_watched",
]);

export const feedbackBody = z
  .object({
    contentId: objectId,
    contentType: contentType.default("movie"),
    action: z.enum(FEEDBACK_ACTIONS),
  })
  .strict();

export const feedbackParams = z.object({ contentId: objectId }).strict();

// DELETE /api/feedback/:contentId?clear=sentiment|watched  (no `clear` = clear everything)
export const feedbackQuery = z
  .object({
    profileId: objectId,
    contentType: contentType.optional(),
    clear: z.enum(["sentiment", "watched"]).optional(),
  })
  .strict();

// ---------- recommendations (stage C) ----------
// profileId is in every query: the ownership guard already checked it, the schema only lets it through.
const intIn = (min, max, fallback) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

// GET /api/recommendations?snapshotId=&page=&limit=
export const pageQuery = z
  .object({
    profileId: objectId,
    snapshotId: z.string().min(8).max(32).optional(),
    page: intIn(1, 50, 1),
    limit: intIn(1, 50, 20),
  })
  .strict();

export const similarParams = z.object({ id: objectId }).strict();
export const similarQuery = z.object({ profileId: objectId, limit: intIn(1, 24, 12) }).strict();
export const homeQuery = z.object({ profileId: objectId }).strict();

// q: control characters stripped, then trimmed, 1..100 chars (it is also sent to Groq, so the cap bounds cost).
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
export const searchQuery = z
  .object({
    profileId: objectId,
    q: z
      .string()
      .transform((value) => value.replace(CONTROL, " ").trim())
      .pipe(z.string().min(1, "Search query is required").max(100, "Search query is too long")),
    limit: intIn(1, 50, 20),
  })
  .strict();
