import { z } from "zod";
import { MATURITY_LEVELS, SERIES_STATUSES } from "../config/constants.js";
import { parseList, parseHttpUrl } from "../utils/parse.js";

/*
| Body schemas for the series admin routes (doc 3, M4). Used with validate(schema), which replaces req.body
| with the parsed data and answers 400 VALIDATION_ERROR with a per-field `fields` map.
|
| - Unknown keys are STRIPPED, so a client can never set _id, series, season, seasonNumber (on episodes), views,
|   publishedAt, createdBy, videoUrl or isPublished through create/update (publishing has its own route).
| - Multipart forms and the admin UI send "" for empty inputs: blank means "not sent".
| - Numbers arrive as strings in multipart forms, so they are converted here, but only real numbers and
|   numeric strings are accepted (never [], true or null).
| - Cross-field rules (intro window inside the duration) live in the model validators; they are mapped to 400 by
|   the central error handler.
*/

const blankToUndefined = (value) => (value === "" || value === null ? undefined : value);
const optional = (inner) => z.preprocess(blankToUndefined, inner.optional());

const text = (name, { min = 1, max }) =>
  z
    .string({ error: `${name} is required` })
    .trim()
    .min(min, `${name} is required`)
    .max(max, `${name} must be at most ${max} characters`);

const toNumber = (value) =>
  typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : Number.NaN;

const number = (name, { min, max, int = false }) => {
  let schema = z.number({ error: `${name} must be a number` }).finite(`${name} must be a number`);
  if (int) schema = schema.int(`${name} must be a whole number`);
  return schema.min(min, `${name} must be at least ${min}`).max(max, `${name} must be at most ${max}`);
};
const requiredNumber = (name, opts) => z.preprocess((v) => toNumber(blankToUndefined(v)), number(name, opts));
const optionalNumber = (name, opts) =>
  z.preprocess((v) => (blankToUndefined(v) === undefined ? undefined : toNumber(v)), number(name, opts).optional());

// The edit form is multipart, so numbers arrive as strings. Blank = not sent, null (JSON) = clear.
const blankOrNumber = (v) => (v === "" ? undefined : typeof v === "string" ? toNumber(v) : v);

const url = (name) =>
  z.string({ error: `${name} is required` }).superRefine((value, ctx) => {
    try {
      parseHttpUrl(value, { name });
    } catch (error) {
      ctx.addIssue({ code: "custom", message: error.message });
    }
  });

const boolish = (name) =>
  z.preprocess(
    (v) => (v === "true" ? true : v === "false" ? false : blankToUndefined(v)),
    z.boolean({ error: `${name} must be true or false` }).optional(),
  );

const list = (name, { max, itemMax }) =>
  z.preprocess(
    (v) => (blankToUndefined(v) === undefined ? undefined : parseList(v)),
    z
      .array(z.string().max(itemMax, `Each ${name} entry must be at most ${itemMax} characters`))
      .max(max, `At most ${max} ${name} entries`)
      .optional(),
  );

const date = (name) =>
  z.preprocess(
    (v) => (typeof v === "string" || typeof v === "number" ? new Date(v) : v),
    z.date({ error: `${name} must be a valid date` }),
  );

// Rejects keys that must never be changed after creation with a clear message (S41).
const refuseKeys = (keys, message, schema) =>
  z
    .any()
    .superRefine((input, ctx) => {
      if (input && typeof input === "object") {
        for (const key of keys) {
          if (Object.hasOwn(input, key)) ctx.addIssue({ code: "custom", path: [key], message });
        }
      }
    })
    .pipe(schema);

const atLeastOne = (message) => (data, ctx) => {
  if (!Object.values(data).some((value) => value !== undefined)) ctx.addIssue({ code: "custom", message });
};

// ---------------- series ----------------
const seriesShape = {
  title: text("title", { max: 120 }),
  description: text("description", { max: 500 }),
  longDescription: optional(z.string().trim().max(3000, "longDescription must be at most 3000 characters")),
  poster: url("poster"),
  backdrop: url("backdrop"),
  genres: list("genres", { max: 8, itemMax: 30 }),
  cast: list("cast", { max: 30, itemMax: 60 }),
  releaseYear: requiredNumber("releaseYear", { min: 1900, max: new Date().getFullYear() + 2, int: true }),
  maturityRating: z.enum(MATURITY_LEVELS, { error: `maturityRating must be one of: ${MATURITY_LEVELS.join(", ")}` }),
  language: optional(z.string().trim().max(40, "language must be at most 40 characters")),
  creator: optional(z.string().trim().max(100, "creator must be at most 100 characters")),
  trailerUrl: optional(url("trailerUrl")),
  status: optional(z.enum(SERIES_STATUSES, { error: `status must be one of: ${SERIES_STATUSES.join(", ")}` })),
  match: optionalNumber("match", { min: 0, max: 100 }),
  isNewRelease: boolish("isNewRelease"),
  isTop10: boolish("isTop10"),
};

export const seriesCreateSchema = z.object(seriesShape);

// Every field optional, at least one required. A blank value means "leave as is".
const seriesUpdateShape = {
  ...seriesShape,
  title: optional(seriesShape.title),
  description: optional(seriesShape.description),
  poster: optional(seriesShape.poster),
  backdrop: optional(seriesShape.backdrop),
  releaseYear: optionalNumber("releaseYear", { min: 1900, max: new Date().getFullYear() + 2, int: true }),
  maturityRating: optional(seriesShape.maturityRating),
};
export const seriesUpdateSchema = z.object(seriesUpdateShape).superRefine(atLeastOne("Send at least one field to change"));

// ---------------- seasons ----------------
export const seasonCreateSchema = z.object({
  seasonNumber: requiredNumber("seasonNumber", { min: 1, max: 99, int: true }),
  title: optional(z.string().trim().max(100, "title must be at most 100 characters")),
  description: optional(z.string().trim().max(1000, "description must be at most 1000 characters")),
  poster: optional(url("poster")),
  releaseDate: optional(date("releaseDate")),
});

// `releaseDate: null` clears the date (a blank string means "not sent"). seasonNumber is refused (S41).
export const seasonUpdateSchema = refuseKeys(
  ["seasonNumber", "series"],
  "Season number cannot be changed. Create a new season instead.",
  z
    .object({
      title: optional(z.string().trim().max(100, "title must be at most 100 characters")),
      description: optional(z.string().trim().max(1000, "description must be at most 1000 characters")),
      poster: optional(url("poster")),
      releaseDate: z.preprocess((v) => (v === "" ? undefined : v), z.union([z.null(), date("releaseDate")]).optional()),
    })
    .superRefine(atLeastOne("Send at least one field to change")),
);

// ---------------- episodes (validate runs AFTER multer, doc 3 M5) ----------------
const episodeShape = {
  episodeNumber: requiredNumber("episodeNumber", { min: 1, max: 999, int: true }),
  title: text("title", { max: 150 }),
  description: optional(z.string().trim().max(1500, "description must be at most 1500 characters")),
  durationSec: requiredNumber("durationSec", { min: 1, max: 86400 }),
  thumbnail: url("thumbnail"),
  releaseDate: optional(date("releaseDate")),
  introStartSec: optionalNumber("introStartSec", { min: 0, max: 86400 }),
  introEndSec: optionalNumber("introEndSec", { min: 0, max: 86400 }),
};
export const episodeCreateSchema = z.object(episodeShape);

// Every field optional. "At least one field OR a new video file" is checked by the controller (the schema cannot see req.file).
export const episodeUpdateSchema = refuseKeys(
  ["season", "seasonNumber", "series"],
  "An episode cannot be moved to another season. Create a new episode instead.",
  z.object({
    episodeNumber: optionalNumber("episodeNumber", { min: 1, max: 999, int: true }),
    title: optional(episodeShape.title),
    description: episodeShape.description,
    durationSec: optionalNumber("durationSec", { min: 1, max: 86400 }),
    thumbnail: optional(episodeShape.thumbnail),
    releaseDate: z.preprocess((v) => (v === "" ? undefined : v), z.union([z.null(), date("releaseDate")]).optional()),
    introStartSec: z.preprocess(blankOrNumber, z.union([z.null(), number("introStartSec", { min: 0, max: 86400 })]).optional()),
    introEndSec: z.preprocess(blankOrNumber, z.union([z.null(), number("introEndSec", { min: 0, max: 86400 })]).optional()),
  }),
);

// ---------------- publish / watchlist ----------------
// A real JSON boolean (the string "true" is refused).
export const publishSchema = z.object({ isPublished: z.boolean({ error: "isPublished must be true or false" }) });

// POST /api/watchlist/:id  (wired in stage 3 together with the controller change)
export const watchlistBodySchema = z.object({
  profileId: z.string({ error: "profileId is required" }).min(1, "profileId is required"),
  kind: z.enum(["movie", "series"], { error: "kind must be movie or series" }).default("movie"),
});
