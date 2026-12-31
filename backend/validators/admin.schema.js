// Every admin body and query. All strict: an unknown key is a 400, so role/isActive/views can never ride along.
// Query values stay strings or are coerced here only to CHECK them; services parse req.query with parseListQuery.
import { z } from "zod";
import { ROLES, PLAN_CODES, PAYMENT_STATUS, SUBSCRIPTION_STATUS, MATURITY_LEVELS, QUALITY_LADDER, AUDIT_ACTIONS } from "../config/constants.js";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const text = (max) => z.string().trim().min(1).max(max);
const bool = z.enum(["true", "false"]);
const int = (min, max) => z.coerce.number().int().min(min).max(max);
const date = z.iso.date();
const values = (object) => z.enum(Object.values(object));

const filters = { q: z.string().trim().max(100).optional(), sort: z.string().max(40).optional(), from: date.optional(), to: date.optional() };
const paging = { page: int(1, 1000000).optional(), limit: int(1, 100).optional() };
// The export takes exactly the list's filters minus paging, so a file always equals what the table showed.
const listAndExport = (shape) => ({ list: z.strictObject({ ...paging, ...filters, ...shape }), export: z.strictObject({ ...filters, ...shape }) });

export const users = listAndExport({ role: values(ROLES).optional(), isActive: bool.optional(), planCode: values(PLAN_CODES).optional() });
export const movies = listAndExport({
  isPublished: bool.optional(), maturityRating: z.enum(MATURITY_LEVELS).optional(), genres: text(40).optional(),
  language: text(20).optional(), year: int(1880, 2200).optional(),
});
export const series = listAndExport({ isPublished: bool.optional(), maturityRating: z.enum(MATURITY_LEVELS).optional(), genres: text(40).optional() });
export const payments = listAndExport({ status: values(PAYMENT_STATUS).optional(), planCode: values(PLAN_CODES).optional(), userId: objectId.optional() });
export const subscriptions = z.strictObject({ ...paging, ...filters, status: values(SUBSCRIPTION_STATUS).optional(), planCode: values(PLAN_CODES).optional(), userId: objectId.optional() });
export const audit = listAndExport({
  action: z.enum(AUDIT_ACTIONS).optional(), actor: objectId.optional(), targetType: text(30).optional(),
  targetId: text(40).optional(), result: z.enum(["success", "failure", "partial"]).optional(),
});
export const loginActivity = z.strictObject({ ...paging, ...filters, success: bool.optional(), user: objectId.optional() });
export const seasonsList = z.strictObject({ series: objectId });
export const episodesList = z.strictObject({ season: objectId });

const range = { range: z.enum(["7d", "30d", "90d", "12m"]).optional(), from: date.optional(), to: date.optional() };
const bothOrNeither = [(q) => Boolean(q.from) === Boolean(q.to), { message: "from and to go together", path: ["from"] }];
export const rangeQuery = z.strictObject(range).refine(...bothOrNeither);
export const viewsExportQuery = rangeQuery;

export const userActive = z.strictObject({ isActive: z.boolean(), reason: z.string().trim().max(200).optional() });
// superadmin is deliberately missing: only scripts/make-admin.js creates one.
export const userRole = z.strictObject({ role: z.enum([ROLES.USER, ROLES.SUPPORT, ROLES.ADMIN]), password: z.string().min(1).max(128) });
export const userNote = z.strictObject({ note: z.string().trim().max(500) });
export const profileUpdate = z
  .strictObject({ name: text(30).optional(), maturityLevel: z.enum(MATURITY_LEVELS).optional(), isKids: z.boolean().optional() })
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
export const activeToggle = z.strictObject({ isActive: z.boolean() });
export const publish = z.strictObject({ isPublished: z.boolean() });

const ids = z.array(objectId).min(1).refine((list) => new Set(list).size === list.length, "ids must be unique");
export const contentBulk = z
  .strictObject({ type: z.enum(["movie", "series", "season", "episode"]), action: z.enum(["publish", "unpublish", "delete"]), ids, confirm: z.literal("DELETE").optional() })
  .refine((b) => b.action !== "delete" || b.confirm === "DELETE", { message: 'Send confirm: "DELETE" to delete', path: ["confirm"] });
export const userBulk = z.strictObject({ action: z.enum(["activate", "deactivate"]), ids });

// The three plans are fixed: name, price, limits and features can change; code and rank cannot.
export const planParams = z.strictObject({ code: values(PLAN_CODES) });
export const planUpdate = z
  .strictObject({
    name: text(40).optional(),
    pricePaise: z.number().int().min(100).max(10000000).optional(),
    maxStreams: z.number().int().min(1).max(10).optional(),
    maxQuality: z.literal(QUALITY_LADDER).optional(),
    features: z.array(text(80)).max(10).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
