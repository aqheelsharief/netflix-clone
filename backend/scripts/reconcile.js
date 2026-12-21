// Usage:  npm run billing:reconcile
// Runs reconciliation now and prints the report. Exit code 2 if any amount_mismatch was flagged.
// In simulated mode the gateway knows nothing after a restart, so it reports provider_unknown and changes nothing.
import { isMain, runCli } from "./lib/billingCli.js";

export const USAGE = `Run billing reconciliation now.

  node scripts/reconcile.js [--limit 200]

  exit codes: 0 ok, 1 error, 2 an amount_mismatch was flagged (money is never edited automatically)`;

export const summarize = (report) => {
  if (report === "already_running") return { lines: ["reconciliation is already running in this process"], code: 0 };
  const counts = {};
  for (const f of report.flagged ?? []) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
  const lines = [
    `checked ${report.checked}, fixed ${report.fixed?.length ?? 0}, flagged ${report.flagged?.length ?? 0}, errors ${report.errors ?? 0}${report.aborted ? " (ABORTED early)" : ""}`,
    ...(report.fixed ?? []).map((f) => `fixed   ${f.kind}  subscription ${f.subscriptionId}`),
    ...(report.flagged ?? []).map((f) => `flagged ${f.kind}  subscription ${f.subscriptionId}`),
  ];
  if (counts.provider_unknown) lines.push("note: provider_unknown means the gateway has no record (normal in simulated mode)");
  return { lines, code: counts.amount_mismatch ? 2 : 0 };
};

if (isMain(import.meta.url)) {
  await runCli({
    usage: USAGE,
    spec: { limit: { type: "int" } },
    main: async ({ flags, log }) => {
      const { getContainer } = await import("../services/billing/container.js");
      const report = await getContainer().reconciliation.runOnce({ limit: flags.limit ?? 200 });
      const { lines, code } = summarize(report);
      for (const l of lines) log(l);
      return code;
    },
  });
}
