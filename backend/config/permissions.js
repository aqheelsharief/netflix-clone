// The one place that decides who can do what (Task 6). Nothing else compares a role string.
import { ROLES, ROLE_LIST } from "./constants.js";

export const ROLE_RANK = Object.freeze({ [ROLES.USER]: 0, [ROLES.SUPPORT]: 1, [ROLES.ADMIN]: 2, [ROLES.SUPERADMIN]: 3 });

const S = ["support", "admin", "superadmin"];
const A = ["admin", "superadmin"];
const SA = ["superadmin"];

export const PERMISSIONS = Object.freeze({
  "dashboard:read": S,
  "analytics:read": A,
  "users:read": S,
  "users:write": A,
  "users:role": SA,
  "sessions:read": S,
  "sessions:revoke": S, // doc 1 D3 (beats the doc 2 table): support may sign a user out
  "profiles:write": A,
  "content:read": S,
  "content:write": A,
  "content:delete": A,
  "plans:read": S,
  "plans:write": A,
  "billing:read": S,
  "exports:run": A,
  "audit:read": A,
  "audit:export": A, // doc 1 D3: admin has everything except users:role
});

export const can = (role, permission) =>
  Object.hasOwn(PERMISSIONS, permission) && PERMISSIONS[permission].includes(role);
export const permissionsOf = (role) => Object.keys(PERMISSIONS).filter((p) => can(role, p));
export const isStaff = (role) => (ROLE_RANK[role] ?? 0) >= 1;
// Full admins: stream without a plan and hold no stream slot (D26). Support does not.
export const isAdminRole = (role) => (ROLE_RANK[role] ?? 0) >= ROLE_RANK.admin;
export const outranks = (actorRole, targetRole) =>
  ROLE_LIST.includes(actorRole) && ROLE_LIST.includes(targetRole) && ROLE_RANK[actorRole] > ROLE_RANK[targetRole];
