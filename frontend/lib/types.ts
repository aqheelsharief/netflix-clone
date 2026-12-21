// Mirrors the backend responses for Task 3 (sessions, devices, security).

export type DeviceType = "desktop" | "mobile" | "tablet" | "other";

export type SessionItem = {
  id: string;
  deviceLabel: string;
  deviceType: DeviceType;
  browser: string;
  os: string;
  location: string;
  /** Already masked by the server (203.0.*.*). The raw IP never reaches the browser. */
  ipMasked: string;
  createdAt: string;
  lastActiveAt: string;
  isCurrent: boolean;
};

export type ActivityStatus =
  | "active"
  | "signed_out"
  | "revoked"
  | "expired"
  | "failed"
  | "blocked";

export type ActivityItem = {
  id: string;
  kind: "login" | "failed_login";
  at: string;
  deviceLabel: string;
  location: string;
  ipMasked: string;
  status: ActivityStatus;
  endedAt: string | null;
  isCurrent: boolean;
};

export type SecuritySettings = {
  alertOnNewDevice: boolean;
  alertOnUnusualLocation: boolean;
  alertOnFailures: boolean;
  /** 10..100. The UI offers Sensitive 20 / Normal 40 / Strict 70. */
  threshold: number;
};

export type ApiErrorInfo = {
  message: string;
  code?: string;
  retryAfterSec?: number;
  fields?: Record<string, string>;
  /** HTTP status, when the server answered at all. */
  status?: number;
  /** The raw error body: HAS_CHILDREN carries { seasons, episodes } here. */
  data?: Record<string, unknown>;
};

// ---- Task 2: streaming + progress ----

export type StreamGrant = {
  /** Absolute URL, ready for <video src>. Contains a short-lived signed token. */
  url: string;
  expiresAt: string;
  ttlSec: number;
  /** Task 4: the quality granted (null for admin previews), the renditions this title has, and the plan's screen limit. */
  quality?: number | null;
  availableQualities?: number[];
  maxStreams?: number | null;
};

export type PlaybackProgress = {
  contentType: string;
  contentId: string;
  positionSec: number;
  durationSec: number;
  percent: number;
  completed: boolean;
  lastPlayedAt: string;
  clientUpdatedAt: string | null;
};

export type ProgressPayload = {
  profileId: string;
  contentType: string;
  contentId: string;
  positionSec: number;
  durationSec: number;
  /** ms since epoch, taken when the position was read (not when the request is sent). */
  clientTs: number;
};

// ---------- Task 1: recommendations (mirrors the backend contract, field names unchanged) ----------

export type RecSource = "ai" | "heuristic" | "cold_start" | "text";
export type Sentiment = "not_interested" | "more_like_this" | null;
export type FeedbackAction =
  | "not_interested"
  | "more_like_this"
  | "already_watched"
  | "clear_sentiment"
  | "clear_watched";

export interface RecItem {
  id: string;
  /** Task 5: the home series row and search hits carry kind "series" (absent = movie). */
  kind?: "movie" | "series";
  contentType: "movie" | "series";
  title: string;
  description?: string;
  poster?: string;
  backdrop?: string;
  year?: number;
  rating?: string;
  duration?: string;
  genres: string[];
  cast?: string[];
  language?: string;
  maturityRating?: string;
  isNew?: boolean;
  isTop10?: boolean;
  matchPct?: number;
  reason?: string;
  feedback?: { sentiment: Sentiment; watched: boolean };
}

export interface RecRow {
  key: string;
  title: string;
  items: RecItem[];
}

export interface HomeResponse {
  snapshotId: string;
  source: RecSource;
  generatedAt: string;
  rows: RecRow[];
  nextPage: number | null;
}

export type PageResponse =
  | { snapshotId: string; page: number; items: RecItem[]; hasMore: boolean; reset?: false }
  | ({ reset: true } & HomeResponse);

export interface SearchResponse {
  query: string;
  source: "ai" | "text";
  items: RecItem[];
}

export interface SimilarResponse {
  seedId: string;
  items: RecItem[];
}

export interface FeedbackState {
  contentId: string;
  contentType: "movie" | "series";
  sentiment: Sentiment;
  watched: boolean;
}

/** What the UI needs to draw a feedback control for one title. */
export type FeedbackView = { sentiment: Sentiment; watched: boolean; busy: boolean };
