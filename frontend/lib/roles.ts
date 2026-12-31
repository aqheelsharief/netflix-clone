/*
| The one place the frontend reads a role string. UX only: every rule is enforced by the backend
| (backend config/permissions.js), this just avoids showing buttons that would answer 403.
*/
export type Role = "user" | "support" | "admin" | "superadmin";

const RANK: Record<string, number> = { user: 0, support: 1, admin: 2, superadmin: 3 };

export const rankOf = (role: string | null | undefined) => RANK[role ?? ""] ?? 0;
/** Support and above: may open the admin area. */
export const isStaff = (role: string | null | undefined) => rankOf(role) >= RANK.support;
/** Admin and superadmin: may manage content and stream without a plan. */
export const isFullAdmin = (role: string | null | undefined) => rankOf(role) >= RANK.admin;
