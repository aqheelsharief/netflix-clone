import HttpError from "./HttpError.js";
import { MATURITY_LEVELS } from "../config/constants.js";

/*
| Small parsing helpers shared by the movie and series controllers.
| The first eight were moved here UNCHANGED from controllers/movie.controller.js (same names, same
| return values, same thrown errors); the rest are new for Task 5.
*/

export const asString = (value) => (typeof value === "string" ? value.trim() : "");

export const toBool = (value) => value === true || value === "true";

// Accepts ["a","b"], '["a","b"]' (JSON string) or "a, b" (comma string).
export const parseList = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value !== "string" || !value.trim()) return [];

  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item).trim()).filter(Boolean);
    }
  } catch {
    // not JSON, fall through to comma split
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
};

export const parseYear = (value) => {
  const year = Number(value);
  const maxYear = new Date().getFullYear() + 5;
  if (!Number.isInteger(year) || year < 1888 || year > maxYear) {
    throw new HttpError(400, "Year must be a valid year");
  }
  return year;
};

export const parseMatch = (value) => {
  if (value === undefined || value === null || value === "") return 0;
  const match = Number(value);
  if (!Number.isFinite(match) || match < 0 || match > 100) {
    throw new HttpError(400, "Match must be a number between 0 and 100");
  }
  return match;
};

export const parseMaturity = (value) => {
  if (!MATURITY_LEVELS.includes(value)) {
    throw new HttpError(
      400,
      `Maturity rating must be one of: ${MATURITY_LEVELS.join(", ")}`,
    );
  }
  return value;
};

export const parseReleaseDate = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, "Release date is not a valid date");
  }
  return date;
};

// ?genre=a&genre=b makes Express give us an array: only accept plain strings.
export const queryString = (value) => (typeof value === "string" ? value.trim() : "");

/*
|--------------------------------------------------------------------------
| New in Task 5
|--------------------------------------------------------------------------
*/

const validation = (name, message) =>
  new HttpError(400, message, "VALIDATION_ERROR", { fields: { [name]: message } });

// page min 1, limit clamped to [1, maxLimit]; anything that is not a number falls back to the defaults.
// Same behaviour as the inline code in getMovies.
export const parsePagination = (query = {}, { defaultLimit = 20, maxLimit = 100 } = {}) => {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || defaultLimit, 1), maxLimit);
  return { page, limit, skip: (page - 1) * limit };
};

// Exactly what getMovies sends: totalPages is Math.ceil(total / limit), so an empty list says 0.
export const buildPagination = (page, limit, total) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});

// An integer in [min, max], or a 400 that names the field. Used for season and episode numbers.
// Accepts numbers and numeric strings (multipart forms send everything as strings).
export const parseIntField = (value, { name, min, max }) => {
  const message = `${name} must be an integer between ${min} and ${max}`;
  if (typeof value === "string" && !/^-?\d+$/.test(value.trim())) throw validation(name, message);
  if (typeof value !== "string" && typeof value !== "number") throw validation(name, message);
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw validation(name, message);
  return number;
};

// Non-negative number of seconds, rounded to 1 decimal. `undefined`/empty is allowed when optional.
export const parseSeconds = (value, { name, optional = false } = {}) => {
  if (value === undefined || value === null || value === "") {
    if (optional) return undefined;
    throw validation(name, `${name} is required`);
  }
  if (typeof value !== "string" && typeof value !== "number") {
    throw validation(name, `${name} must be a number of seconds, 0 or more`);
  }
  const number = typeof value === "string" ? (value.trim() === "" ? NaN : Number(value)) : value;
  if (!Number.isFinite(number) || number < 0) {
    throw validation(name, `${name} must be a number of seconds, 0 or more`);
  }
  return Math.round(number * 10) / 10;
};

// http: or https: URL only. Rejects javascript:, data:, relative paths and non-strings.
export const parseHttpUrl = (value, { name, optional = false } = {}) => {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    if (optional) return undefined;
    throw validation(name, `${name} is required`);
  }
  const message = `${name} must be a valid http or https URL`;
  if (typeof value !== "string") throw validation(name, message);
  const text = value.trim();
  let url;
  try {
    url = new URL(text);
  } catch {
    throw validation(name, message);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw validation(name, message);
  return text;
};
