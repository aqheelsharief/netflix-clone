/*
| A list screen keeps its state in the URL. This turns whatever is in the URL (possibly hand edited) into a query
| the backend will accept, and back. Pure, so it is unit tested.
*/
export type TableSpec = {
  /** Sortable fields, same whitelist as the backend. */
  sortable: readonly string[];
  defaultSort: string;
  /** Allowed values per filter; "date" = YYYY-MM-DD, "id" = Mongo id, "text" = free text up to 40 characters. */
  filters: Record<string, readonly string[] | "date" | "id" | "text">;
};

export const PAGE_SIZES = [10, 20, 50, 100] as const;
export const DEFAULT_LIMIT = 20;

export type TableQuery = { page: number; limit: number; sort: string; q: string; filters: Record<string, string> };

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

export const readQuery = (params: { get: (key: string) => string | null }, spec: TableSpec): TableQuery => {
  const page = Number(params.get("page"));
  const limit = Number(params.get("limit"));
  const sort = params.get("sort") ?? "";
  const filters: Record<string, string> = {};
  for (const [key, allowed] of Object.entries(spec.filters)) {
    const value = params.get(key);
    if (!value) continue;
    const valid = allowed === "date" ? isDay(value) : allowed === "id" ? /^[a-f\d]{24}$/i.test(value) : allowed === "text" ? value.length <= 40 : allowed.includes(value);
    if (valid) filters[key] = value;
  }
  if (filters.from && filters.to && filters.from > filters.to) delete filters.from;
  return {
    page: Number.isInteger(page) && page > 0 && page <= 1000000 ? page : 1,
    limit: (PAGE_SIZES as readonly number[]).includes(limit) ? limit : DEFAULT_LIMIT,
    sort: spec.sortable.includes(sort.replace(/^-/, "")) ? sort : spec.defaultSort,
    q: (params.get("q") ?? "").trim().slice(0, 100),
    filters,
  };
};

/** Query for the API and for the address bar: defaults and empty values are left out. */
export const writeQuery = (query: TableQuery, spec: TableSpec): Record<string, string> => {
  const out: Record<string, string> = { ...query.filters };
  if (query.q) out.q = query.q;
  if (query.sort !== spec.defaultSort) out.sort = query.sort;
  if (query.page > 1) out.page = String(query.page);
  if (query.limit !== DEFAULT_LIMIT) out.limit = String(query.limit);
  return out;
};

/** Header click: ascending, descending, back to the module default. */
export const nextSort = (current: string, key: string, fallback: string) => {
  if (current === key) return `-${key}`;
  if (current === `-${key}`) return key === fallback.replace(/^-/, "") ? key : fallback;
  return key;
};
