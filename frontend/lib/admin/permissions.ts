// Keys only. Which role holds what is answered by GET /admin/me, so the UI cannot drift from the backend.
export type Permission =
  | "dashboard:read" | "analytics:read" | "users:read" | "users:write" | "users:role" | "sessions:read" | "sessions:revoke"
  | "profiles:write" | "content:read" | "content:write" | "content:delete" | "plans:read" | "plans:write" | "billing:read"
  | "exports:run" | "audit:read" | "audit:export";

// Only screens that exist are listed; later parts add theirs here.
export const NAV: { group: string; items: { href: string; label: string; permission: Permission }[] }[] = [
  { group: "Overview", items: [{ href: "/admin/dashboard", label: "Dashboard", permission: "dashboard:read" }] },
  {
    group: "Content",
    items: [
      { href: "/admin/movies", label: "Movies", permission: "content:read" },
      { href: "/admin/series", label: "Series", permission: "content:read" },
      { href: "/admin/publishing", label: "Publishing", permission: "content:write" },
      { href: "/admin/uploads", label: "Uploads", permission: "content:write" },
    ],
  },
  {
    group: "People",
    items: [
      { href: "/admin/users", label: "Users", permission: "users:read" },
      { href: "/admin/profiles", label: "Profiles", permission: "users:read" },
      { href: "/admin/sessions", label: "Login activity", permission: "users:read" },
    ],
  },
  {
    group: "Billing",
    items: [
      { href: "/admin/plans", label: "Plans", permission: "plans:read" },
      { href: "/admin/payments", label: "Payments", permission: "billing:read" },
    ],
  },
  { group: "System", items: [{ href: "/admin/audit", label: "Audit log", permission: "audit:read" }] },
];
