// Prints every analytics aggregation so it can be pasted into mongosh.  node scripts/print-pipelines.js [7d|30d|90d|12m]
import "dotenv/config";
import * as pipelines from "../services/analytics/pipelines.js";
import { parseDateRange } from "../utils/dateRange.js";

const range = parseDateRange({ range: process.argv[2] ?? "30d" });
for (const [name, build] of Object.entries(pipelines)) {
  if (name === "bucketKey") continue;
  // EJSON-style dates so the output is valid in mongosh.
  console.log(`\n// ${name}\n${JSON.stringify(build(range), null, 2).replace(/"(\d{4}-\d{2}-\d{2}T[\d:.]+Z)"/g, 'ISODate("$1")')}`);
}
