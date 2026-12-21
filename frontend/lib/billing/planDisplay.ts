import type { Plan } from "./types";

// Plain-language labels for plan facts. Nothing about a plan is hard-coded: these only reword what /plans sends.

export const qualityLabel = (q: number | null | undefined): string => {
  if (q === 1080) return "1080p Full HD";
  if (q === 720) return "720p HD";
  if (q === 480) return "480p";
  return typeof q === "number" ? `${q}p` : "—";
};

export const screensLabel = (n: number | null | undefined): string => {
  if (typeof n !== "number" || n < 1) return "—";
  return n === 1 ? "1 screen at once" : `${n} screens at once`;
};

/** Cheapest first, by rank when present (rank 1 is the entry plan). */
export const sortPlans = (plans: Plan[]): Plan[] =>
  [...plans].sort((a, b) => {
    const ra = typeof a.rank === "number" ? a.rank : Number.MAX_SAFE_INTEGER;
    const rb = typeof b.rank === "number" ? b.rank : Number.MAX_SAFE_INTEGER;
    return ra - rb || a.pricePaise - b.pricePaise;
  });

/** D48: "Most popular" sits on the middle plan, rank 2, and nowhere else. */
export const isMostPopular = (plan: Pick<Plan, "rank">): boolean => plan.rank === 2;

export type ComparisonRow = { label: string; values: string[] };

/** Rows for the comparison table; `formatPrice` is passed in (formatINR) so this stays dependency-free. */
export const buildComparison = (plans: Plan[], formatPrice: (paise: number) => string): ComparisonRow[] => [
  { label: "Price per month", values: plans.map((p) => formatPrice(p.pricePaise)) },
  { label: "Screens at once", values: plans.map((p) => String(p.maxStreams)) },
  { label: "Video quality", values: plans.map((p) => qualityLabel(p.maxQuality)) },
];
