// Column lists (exact order, header text is what Excel shows) and the one rule: count, refuse, audit, then stream.
import { ADMIN_LIMITS } from "../config/constants.js";
import { streamCsv, csvFilename } from "../utils/csv.js";
import { auditService } from "./auditService.js";

const col = (key, header, map) => ({ key, header, ...(map ? { map } : {}) });
const stamp = (value) => (value ? new Date(value).toISOString().replace(/\.\d{3}Z$/, "Z") : "");
const rupees = (paise) => `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
const at = (key, header) => col(key, header, (d) => stamp(d[key]));
const idOf = col("id", "ID", (d) => String(d._id ?? d.id));

export const COLUMNS = Object.freeze({
  users: [idOf, col("name", "Name"), col("email", "Email"), col("role", "Role"), col("isActive", "Active"), col("planCode", "Plan"),
    col("subscriptionStatus", "Subscription status"), at("createdAt", "Registered at"), at("lastLoginAt", "Last login at")],
  movies: [idOf, col("title", "Title"), col("year", "Year"), col("genres", "Genres"), col("language", "Language"),
    col("maturityRating", "Maturity rating"), col("isPublished", "Published"), at("publishedAt", "Published at"), col("views", "Views"), at("createdAt", "Created at")],
  series: [idOf, col("title", "Title"), col("isPublished", "Published"), col("seasonCount", "Seasons"), col("episodeCount", "Episodes"), col("views", "Views"), at("createdAt", "Created at")],
  payments: [idOf, col("email", "User email", (d) => d.owner?.email ?? ""), col("planCode", "Plan"), col("amount", "Amount (INR)", (d) => rupees(d.amountPaise ?? 0)),
    col("currency", "Currency"), col("status", "Status"), col("provider", "Mode"), col("failureCode", "Failure reason"), at("createdAt", "Created at")],
  views: [col("date", "Date"), col("views", "Views"), col("viewers", "Viewers")],
  audit: [at("createdAt", "Time"), col("actorEmail", "Actor email"), col("actorRole", "Actor role"), col("action", "Action"), col("targetType", "Target type"),
    col("target", "Target", (d) => d.targetLabel || d.targetId || ""), col("result", "Result"), col("summary", "Summary"), col("ipMasked", "IP (masked)")],
});

export const createAdminExportService = ({ audit = auditService, maxRows = () => ADMIN_LIMITS.EXPORT_MAX_ROWS } = {}) => ({
  async send({ name, res, actor, filters, total, cursor }) {
    const limit = maxRows();
    // Written BEFORE streaming: a long or cancelled download must still leave a trace. A refused one does not.
    if (total <= limit) {
      await audit.record({ actor, action: `export.${name}`, targetType: "export", targetLabel: name, meta: { filters, expectedRows: total } });
    }
    await streamCsv({ res, filename: csvFilename(name), columns: COLUMNS[name], cursor, total, maxRows: limit });
  },
});
export const adminExportService = createAdminExportService();
