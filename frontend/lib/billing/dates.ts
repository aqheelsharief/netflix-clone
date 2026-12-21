// Dates are shown in Asia/Kolkata, the same as the emails.
const TZ = "Asia/Kolkata";
const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
const DAY_TIME = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: TZ });

const toDate = (value: string | Date | null | undefined): Date | null => {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** "28 Nov 2026". Empty string when there is no usable date. */
export function formatDate(value: string | Date | null | undefined): string {
  const d = toDate(value);
  return d ? DAY.format(d) : "";
}

/** "28 Nov 2026, 3:30 pm" */
export function formatDateTime(value: string | Date | null | undefined): string {
  const d = toDate(value);
  return d ? DAY_TIME.format(d) : "";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from `now` until `value`, rounded up, never below 0. "renews in 12 days". null when there is no date. */
export function daysUntil(value: string | Date | null | undefined, now: Date | number = Date.now()): number | null {
  const d = toDate(value);
  if (!d) return null;
  const diff = d.getTime() - (now instanceof Date ? now.getTime() : now);
  return Math.max(0, Math.ceil(diff / DAY_MS));
}
