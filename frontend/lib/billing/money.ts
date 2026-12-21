// Money is integer paise everywhere; this is the only place it becomes text.
const WHOLE = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const WITH_PAISE = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 29900 -> "₹299", 29950 -> "₹299.50", 150 -> "₹1.50". Anything that is not a whole number of paise -> "—". */
export function formatINR(paise: number | null | undefined): string {
  if (typeof paise !== "number" || !Number.isInteger(paise)) return "—";
  // Integer maths for the split, so no floating point ever decides the digits that are shown.
  const sign = paise < 0 ? -1 : 1;
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const rest = abs % 100;
  if (rest === 0) return WHOLE.format(sign * rupees);
  return WITH_PAISE.format(sign * (rupees + rest / 100));
}
