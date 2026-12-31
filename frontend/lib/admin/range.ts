// The dashboard's date range, kept in the URL. The server validates again; this avoids pointless 400s.
export const PRESETS = ["7d", "30d", "90d", "12m"] as const;
const DAY = 86400000;
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/** Why a custom range is refused, or null. */
export const rangeProblem = (from: string, to: string, today: string): string | null => {
  if (!isDay(from) || !isDay(to)) return "Pick both dates";
  if (from > to) return "From must not be after To";
  if (to > today) return "To cannot be in the future";
  if ((Date.parse(to) - Date.parse(from)) / DAY + 1 > 366) return "At most 366 days";
  return null;
};

/** The API query for whatever the address bar says. Anything odd falls back to 30 days. */
export const readRange = (params: { get: (key: string) => string | null }, today: string): Record<string, string> => {
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  if ((from || to) && !rangeProblem(from, to, today)) return { from, to };
  const range = params.get("range") ?? "";
  return { range: (PRESETS as readonly string[]).includes(range) ? range : "30d" };
};
