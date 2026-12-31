// Money is typed in rupees and sent in paise. String and integer math only: 4.35 * 100 is not 435 in floating point.
export const rupeesToPaise = (text: string): number | null => {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
};
export const paiseToRupees = (paise: number) => (paise % 100 ? `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}` : String(paise / 100));

export type PlanValues = { name: string; price: string; maxStreams: string; maxQuality: string; features: string };
type Plan = { name: string; pricePaise: number; maxStreams: number; maxQuality: number; features: string[] };

export const planValues = (p: Plan): PlanValues => ({
  name: p.name, price: paiseToRupees(p.pricePaise), maxStreams: String(p.maxStreams), maxQuality: String(p.maxQuality), features: p.features.join("\n"),
});

/** Field errors, or only what changed. Limits copy the backend's planUpdate schema. */
export const readPlanForm = (v: PlanValues, current: Plan) => {
  const errors: Record<string, string> = {};
  const name = v.name.trim();
  if (!name || name.length > 40) errors.name = "1 to 40 characters";
  const pricePaise = rupeesToPaise(v.price);
  if (pricePaise === null || pricePaise < 100 || pricePaise > 10000000) errors.price = "₹1 to ₹1,00,000, at most 2 decimals";
  const maxStreams = Number(v.maxStreams);
  if (!Number.isInteger(maxStreams) || maxStreams < 1 || maxStreams > 10) errors.maxStreams = "1 to 10";
  const features = v.features.split("\n").map((s) => s.trim()).filter(Boolean);
  if (features.length > 10 || features.some((f) => f.length > 80)) errors.features = "Up to 10 lines of 80 characters";

  const next: Plan = { name, pricePaise: pricePaise ?? 0, maxStreams, maxQuality: Number(v.maxQuality), features };
  const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(current[key as keyof Plan]))) as Partial<Plan>;
  return { errors, patch };
};
