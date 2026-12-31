// What may leave the server on admin routes. Every object is built field by field, never spread.
import { toSessionItem } from "../../services/sessionService.js";

const id = (v) => (v === null || v === undefined ? null : String(v));
const tail = (v) => (v ? `...${String(v).slice(-6)}` : null); // gateway ids are shortened

export const userAdminView = (u, extra = {}) => ({
  id: id(u._id),
  name: u.name,
  email: u.email,
  role: u.role,
  isActive: u.isActive,
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt ?? null,
  deactivatedAt: u.deactivatedAt ?? null,
  adminNote: u.adminNote ?? "",
  forcePasswordReset: Boolean(u.forcePasswordReset),
  profileCount: extra.profileCount ?? 0,
  planCode: extra.subscription?.planCode ?? null,
  subscriptionStatus: extra.subscription?.status ?? null,
});

export const sessionAdminView = (session) => toSessionItem(session, null); // id = opaque session reference

export const profileAdminView = (p) => ({
  id: id(p._id),
  userId: id(p.user),
  name: p.name,
  avatar: p.avatar,
  isKids: p.isKids,
  language: p.language,
  maturityLevel: p.maturityLevel,
  isActive: p.isActive,
  createdAt: p.createdAt,
});

const MOVIE_FIELDS = ["title", "description", "longDescription", "poster", "backdrop", "year", "rating", "duration", "genres", "cast", "match",
  "isNewRelease", "isTop10", "trailerUrl", "director", "language", "maturityRating", "views", "isPublished", "publishedAt", "releaseDate", "createdAt", "updatedAt"];
export const movieAdminView = (m) => ({
  id: id(m._id),
  ...Object.fromEntries(MOVIE_FIELDS.map((f) => [f, m[f] ?? null])),
  hasVideo: Boolean(m.videoUrl), // the file path stays on the server (D12)
});

export const planAdminView = (p) => ({
  id: id(p._id),
  code: p.code,
  name: p.name,
  pricePaise: p.pricePaise,
  currency: p.currency,
  maxStreams: p.maxStreams,
  maxQuality: p.maxQuality,
  rank: p.rank,
  active: p.active,
  features: [...(p.features ?? [])],
  gatewayPlanRef: tail(p.razorpayPlanId),
});

export const subscriptionAdminView = (s) => ({
  id: id(s._id),
  userId: id(s.userId),
  planCode: s.planCode,
  priceSnapshotPaise: s.priceSnapshotPaise,
  status: s.status,
  provider: s.provider,
  gatewayRef: tail(s.providerSubscriptionId),
  currentPeriodStart: s.currentPeriodStart,
  currentPeriodEnd: s.currentPeriodEnd,
  cancelAtPeriodEnd: s.cancelAtPeriodEnd,
  pendingPlanCode: s.pendingPlanCode ?? null,
  createdAt: s.createdAt,
});

export const paymentAdminView = (p) => ({
  id: id(p._id),
  userId: id(p.userId),
  kind: p.kind,
  planCode: p.planCode,
  amountPaise: p.amountPaise,
  refundedPaise: p.refundedPaise ?? 0,
  currency: p.currency,
  status: p.status,
  provider: p.provider,
  method: p.method ?? null,
  gatewayRef: tail(p.providerPaymentId),
  receiptNumber: p.receiptNumber ?? null,
  failureCode: p.failureCode ?? null,
  capturedAt: p.capturedAt ?? null,
  createdAt: p.createdAt,
});

export const auditAdminView = (a) => ({
  id: id(a._id),
  actorId: id(a.actor),
  actorEmail: a.actorEmail,
  actorRole: a.actorRole,
  action: a.action,
  targetType: a.targetType,
  targetId: a.targetId,
  targetLabel: a.targetLabel,
  summary: a.summary,
  meta: a.meta ?? null,
  result: a.result,
  ipMasked: a.ipMasked,
  userAgent: a.userAgent,
  createdAt: a.createdAt,
});

export const loginActivityView = (row, { showEmail = false } = {}) => ({
  id: id(row._id),
  at: row.at,
  success: row.success,
  reason: row.reason ?? null,
  deviceLabel: row.deviceLabel || "Unknown device",
  location: row.location || "Unknown",
  ipMasked: row.ipMasked || "Unknown",
  suspicious: Boolean(row.suspicious),
  reasons: [...(row.reasons ?? [])],
  ...(showEmail ? { email: row.email } : {}),
});
