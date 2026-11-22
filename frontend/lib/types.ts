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
};
