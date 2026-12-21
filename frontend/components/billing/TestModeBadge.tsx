// "Test Mode" is visible on every billing screen (checkout, dashboard, receipt, pricing).
export default function TestModeBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center rounded-full bg-amber-400/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300 ring-1 ring-amber-400/30 ${className}`}>
      Test Mode
    </span>
  );
}
