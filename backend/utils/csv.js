// CSV export: safe for Excel, never buffers the whole file.
import HttpError from "./HttpError.js";
import { ADMIN_LIMITS } from "../config/constants.js";
import { dayKeyIn } from "./dateRange.js";

export const csvEscape = (value) => {
  if (value === null || value === undefined) return "";
  let text = value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.join("; ") : String(value);
  // Formula injection: a cell starting with these runs as a formula in Excel. Numbers are left alone.
  if (typeof value !== "number" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const csvRow = (values) => `${values.map(csvEscape).join(",")}\r\n`;

export const csvFilename = (name, now = new Date()) =>
  `${name}-${dayKeyIn(now, "UTC").replace(/-/g, "")}-${now.toISOString().slice(11, 16).replace(":", "")}.csv`;

const drain = (res) =>
  new Promise((resolve) => {
    const done = () => {
      res.off("drain", done);
      res.off("close", done);
      resolve();
    };
    res.on("drain", done);
    res.on("close", done);
  });

/*
  columns: [{ key, header, map? }]   cursor: anything async-iterable (a Mongoose cursor)
  total:   count done by the caller BEFORE streaming, so "too big" is still a clean JSON error.
*/
export const streamCsv = async ({ res, filename, columns, cursor, total = 0, maxRows = ADMIN_LIMITS.EXPORT_MAX_ROWS }) => {
  if (total > maxRows) {
    await cursor.close?.();
    throw new HttpError(413, `Too many rows to export (${total}). Narrow the filters to ${maxRows} or fewer.`, "EXPORT_TOO_LARGE");
  }
  let closed = false;
  res.on("close", () => {
    closed = true;
  });
  res.on("error", () => {
    closed = true;
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.write(`\uFEFF${csvRow(columns.map((c) => c.header))}`);
  let rows = 0;
  try {
    for await (const doc of cursor) {
      if (closed || rows >= maxRows) break;
      const line = csvRow(columns.map((c) => (c.map ? c.map(doc) : doc[c.key])));
      rows += 1;
      if (res.write(line) === false) await drain(res);
    }
    if (!closed) res.end();
  } catch (error) {
    console.error(`[export] ${filename} failed after ${rows} rows: ${error.message}`);
    res.destroy?.(error); // headers are gone: break the download so it is not mistaken for complete
  } finally {
    await cursor.close?.();
  }
  return rows;
};
