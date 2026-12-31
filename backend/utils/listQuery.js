// Every admin list reads its query string through this. Whitelist only: unknown keys never reach Mongo.
import HttpError from "./HttpError.js";
import escapeRegex from "./escapeRegex.js";
import { parsePagination, buildPagination } from "./parse.js";
import { parseDateRange } from "./dateRange.js";

const bad = (field, message) => new HttpError(400, message, "VALIDATION_ERROR", { fields: { [field]: message } });

const text = (query, key) => {
  const value = query[key];
  if (value === undefined || value === "") return "";
  // Express parses ?a[$ne]=x into an object and ?a=1&a=2 into an array: both are refused.
  if (typeof value !== "string") throw bad(key, `${key} must be a single value`);
  return value.trim();
};

/*
  spec = { sortable: ["createdAt"], defaultSort: "createdAt:desc", searchFields: ["title"],
           filters: { isPublished: "bool", role: ["user","admin"], planCode: "string", user: "id" },
           dateField: "createdAt" }
  Sort accepts "field:asc", "field:desc", "field" or "-field".
*/
export const parseListQuery = (query = {}, spec = {}, now = new Date()) => {
  const { page, limit, skip } = parsePagination(query, { defaultLimit: 20, maxLimit: spec.maxLimit ?? 100 });

  const raw = text(query, "sort") || spec.defaultSort || "createdAt:desc";
  const [name, dir] = raw.split(":");
  const field = name.replace(/^-/, "");
  if (!(spec.sortable ?? ["createdAt"]).includes(field) || (dir !== undefined && !["asc", "desc"].includes(dir))) {
    throw bad("sort", `Cannot sort by "${raw}"`);
  }
  const order = dir === "desc" || name.startsWith("-") ? -1 : 1;
  const sort = { [field]: order, _id: order }; // _id last: no duplicates across pages

  const filter = {};
  for (const [key, kind] of Object.entries(spec.filters ?? {})) {
    const value = text(query, key);
    if (!value) continue;
    if (kind === "bool") {
      if (!["true", "false"].includes(value)) throw bad(key, `${key} must be true or false`);
      filter[key] = value === "true";
    } else if (Array.isArray(kind)) {
      if (!kind.includes(value)) throw bad(key, `${key} must be one of ${kind.join(", ")}`);
      filter[key] = value;
    } else if (kind === "id") {
      if (!/^[a-f\d]{24}$/i.test(value)) throw bad(key, `${key} is not a valid id`);
      filter[key] = value;
    } else {
      filter[key] = value.slice(0, 100);
    }
  }

  const q = text(query, "q").slice(0, 100);
  if (q && spec.searchFields?.length) {
    const regex = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = spec.searchFields.map((f) => ({ [f]: regex }));
  }

  if (spec.dateField && (text(query, "from") || text(query, "to"))) {
    const range = parseDateRange({ from: text(query, "from"), to: text(query, "to") }, now);
    filter[spec.dateField] = { $gte: range.start, $lt: range.end };
  }

  return { filter, sort, skip, limit, page };
};

export const buildListResponse = (items, total, page, limit) => ({
  success: true,
  items,
  pagination: buildPagination(page, limit, total),
});
