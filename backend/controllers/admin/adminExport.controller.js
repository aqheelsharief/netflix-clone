// The one controller group that reaches the audit log itself (through adminExportService): see there why.
import { adminUserService } from "../../services/adminUserService.js";
import { adminContentService } from "../../services/adminContentService.js";
import { adminBillingService } from "../../services/adminBillingService.js";
import { auditService } from "../../services/auditService.js";
import { analyticsService } from "../../services/analytics/analyticsService.js";
import { adminExportService } from "../../services/adminExportService.js";
import { parseDateRange } from "../../utils/dateRange.js";
import { actorOf } from "./respond.js";

export const createExportController = ({
  users = adminUserService, content = adminContentService, billing = adminBillingService,
  auditLog = auditService, analytics = analyticsService, exporter = adminExportService,
} = {}) => {
  const from = (name, query) => async (req, res) => {
    const { total, cursor } = await query(req.query);
    await exporter.send({ name, res, actor: actorOf(req), filters: { ...req.query }, total, cursor });
  };
  return {
    exportUsers: from("users", (q) => users.exportQuery(q)),
    exportMovies: from("movies", (q) => content.exportMovies(q)),
    exportSeries: from("series", (q) => content.exportSeries(q)),
    exportPayments: from("payments", (q) => billing.exportPayments(q)),
    exportAudit: from("audit", (q) => auditLog.exportQuery(q)),
    exportViews: from("views", async (q) => {
      const rows = (await analytics.getViewingTrend(parseDateRange(q))).data;
      return { total: rows.length, cursor: rows };
    }),
  };
};
