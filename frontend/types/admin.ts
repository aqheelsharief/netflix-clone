// Mirrors backend utils/serializers/admin.js. Secrets have no field here on purpose.
import type { Permission } from "@/lib/admin/permissions";
import type { Role } from "@/lib/roles";

export type Pagination = { page: number; limit: number; total: number; totalPages: number };
export type Paged<T> = { items: T[]; pagination: Pagination };

export type AdminMe = { id: string; name: string; email: string; role: Role; rank: number; permissions: Permission[] };

export type LoginRow = {
  id: string; at: string; success: boolean; reason: string | null; deviceLabel: string; location: string;
  ipMasked: string; suspicious: boolean; reasons: string[]; email?: string;
};

export type AdminUser = {
  id: string; name: string; email: string; role: Role; isActive: boolean; createdAt: string; lastLoginAt: string | null;
  deactivatedAt: string | null; adminNote: string; forcePasswordReset: boolean; profileCount: number;
  planCode: string | null; subscriptionStatus: string | null;
};
export type AdminUserDetail = AdminUser & { renewsAt: string | null; recentLogins: LoginRow[] };

export type AdminSession = {
  id: string; deviceLabel: string; deviceType: string; browser: string; os: string; location: string;
  ipMasked: string; createdAt: string; lastActiveAt: string;
};

export type MaturityLevel = "All" | "7+" | "13+" | "16+" | "18+";
export type AdminProfile = {
  id: string; userId: string; name: string; avatar: string; isKids: boolean; language: string;
  maturityLevel: MaturityLevel; isActive: boolean; createdAt: string;
};

export type AdminSubscription = {
  id: string; planCode: string; priceSnapshotPaise: number; status: string; provider: string;
  currentPeriodStart: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; createdAt: string;
};
export type AdminPayment = {
  id: string; planCode: string; amountPaise: number; status: string; provider: string; failureCode: string | null; createdAt: string;
};
export type UserBilling = { subscriptions: AdminSubscription[]; payments: AdminPayment[] };

export type AdminMovie = {
  id: string; title: string; description: string; longDescription: string | null; poster: string; backdrop: string; year: number;
  rating: string; duration: string; genres: string[]; cast: string[]; match: number | null; isNewRelease: boolean; isTop10: boolean;
  trailerUrl: string | null; director: string | null; language: string | null; maturityRating: MaturityLevel; views: number;
  isPublished: boolean; releaseDate: string | null; createdAt: string; hasVideo: boolean;
};
export type AdminSeriesRow = {
  id: string; title: string; poster: string; releaseYear: number; isPublished: boolean; views: number;
  seasonCount: number; episodeCount: number; publishedEpisodeCount: number; createdAt: string;
};
export type BulkRequest = { type: "movie" | "series"; action: "publish" | "unpublish" | "delete"; ids: string[]; confirm?: "DELETE" };
export type BulkResult = { results: { id: string; ok: boolean; message?: string }[]; okCount: number; failCount: number };

export type AdminPlan = {
  code: string; name: string; pricePaise: number; currency: string; maxStreams: number; maxQuality: number;
  active: boolean; features: string[]; subscriberCount: number;
};
export type PlanPatch = Partial<Pick<AdminPlan, "name" | "pricePaise" | "maxStreams" | "maxQuality" | "features">>;
type Owner = { id: string; name: string; email: string } | null;
export type PaymentRow = {
  id: string; user: Owner; planCode: string; amountPaise: number; status: string; provider: string;
  failureCode: string | null; receiptNumber: string | null; createdAt: string;
};
export type SubscriptionRow = {
  id: string; user: Owner; planCode: string; priceSnapshotPaise: number; status: string; provider: string;
  currentPeriodStart: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; createdAt: string;
};
export type AuditRow = {
  id: string; actorId: string; actorEmail: string; actorRole: string; action: string; targetType: string; targetId: string;
  targetLabel: string; summary: string; meta: Record<string, unknown> | null; result: "success" | "failure" | "partial";
  ipMasked: string; createdAt: string;
};

export type Health = { draftMovies: number; draftSeries: number; draftEpisodes: number; activeSessions: number; auditWriteFailures: number };
export type Metric<T> = { data: T; generatedAt: string; cached: boolean };
export type Summary = {
  users: { total: number; newInRange: number; activeInRange: number; activeNow: number } | null;
  views: { total: number; perDayAvg: number } | null;
  watchlistAdds: number | null;
  subscriptions: { active: number; pastDue: number } | null;
  revenue: { total: number; includesSimulated: boolean } | null;
  failedPayments: { total: number } | null;
};
