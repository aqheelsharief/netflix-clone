// Turns ?from=&to= (calendar days) or ?range=30d into UTC instants, using the calendar of ANALYTICS_TZ.
import HttpError from "./HttpError.js";
import { env } from "../config/env.js";
import { ADMIN_LIMITS } from "../config/constants.js";

const DAY = 86400000;
const PRESETS = Object.freeze({ "7d": 7, "30d": 30, "90d": 90, "12m": 365 });

const partsIn = (date, tz) => {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  return Object.fromEntries(f.formatToParts(date).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]));
};

export const dayKeyIn = (date, tz) => {
  const p = partsIn(date, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
};

// Calendar arithmetic on "YYYY-MM-DD" strings (no time zones involved).
export const addDays = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// UTC instant of 00:00 on that calendar day in the zone. Two passes handle DST changes.
export const startOfDayIn = (key, tz) => {
  const wanted = Date.parse(`${key}T00:00:00Z`);
  const offset = (instant) => {
    const p = partsIn(new Date(instant), tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instant;
  };
  let instant = wanted - offset(wanted);
  instant = wanted - offset(instant);
  return new Date(instant);
};

const bad = (field, message) => new HttpError(400, message, "VALIDATION_ERROR", { fields: { [field]: message } });

const readDay = (value, field) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || addDays(value, 0) !== value) {
    throw bad(field, `${field} must be a date like 2026-12-31`);
  }
  return value;
};

export const parseDateRange = (query = {}, now = new Date(), tz = env.ANALYTICS_TZ) => {
  const today = dayKeyIn(now, tz);
  const has = (v) => v !== undefined && v !== "";
  let from;
  let to;
  if (has(query.from) || has(query.to)) {
    to = has(query.to) ? readDay(query.to, "to") : today;
    if (to > today) to = today;
    from = has(query.from) ? readDay(query.from, "from") : addDays(to, -29);
    if (from > to) throw bad("from", "from must not be after to");
  } else {
    const preset = has(query.range) ? query.range : "30d";
    if (typeof preset !== "string" || !Object.hasOwn(PRESETS, preset)) throw bad("range", `range must be one of ${Object.keys(PRESETS).join(", ")}`);
    to = today;
    from = addDays(today, -(PRESETS[preset] - 1));
  }
  const days = (Date.parse(to) - Date.parse(from)) / DAY + 1;
  if (days > ADMIN_LIMITS.RANGE_MAX_DAYS) {
    throw new HttpError(400, `The date range can be at most ${ADMIN_LIMITS.RANGE_MAX_DAYS} days`, "RANGE_TOO_LARGE");
  }
  return {
    from, to, days, tz,
    start: startOfDayIn(from, tz),
    end: startOfDayIn(addDays(to, 1), tz), // exclusive
    bucket: days > ADMIN_LIMITS.WEEKLY_BUCKET_OVER_DAYS ? "week" : "day",
  };
};
