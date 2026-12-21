import { formatINR } from "@/lib/billing/money";
import { buildComparison } from "@/lib/billing/planDisplay";
import type { Plan } from "@/lib/billing/types";

// Hidden under 640 px (the cards already show these facts and a wide table would scroll sideways).
export const COMPARISON_VISIBILITY = "hidden sm:block";

export default function PlanComparison({ plans }: { plans: Plan[] }) {
  if (plans.length === 0) return null;
  const rows = buildComparison(plans, formatINR);
  return (
    <section aria-labelledby="compare-heading" className={`mt-12 ${COMPARISON_VISIBILITY}`}>
      <h2 id="compare-heading" className="mb-4 text-xl font-bold">Compare plans</h2>
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-white/15">
            <th scope="col" className="py-3 pr-4 font-medium text-white/60"><span className="sr-only">Feature</span></th>
            {plans.map((p) => <th key={p.code} scope="col" className="px-4 py-3 font-semibold">{p.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-white/10">
              <th scope="row" className="py-3 pr-4 font-medium text-white/70">{row.label}</th>
              {row.values.map((v, i) => <td key={plans[i].code} className="px-4 py-3">{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
