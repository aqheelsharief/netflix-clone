"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AdminMe } from "@/types/admin";
import type { Permission } from "@/lib/admin/permissions";

type Value = { me: AdminMe; can: (permission: Permission) => boolean; refresh: () => void };
const Context = createContext<Value | null>(null);

export function AdminMeProvider({ me, refresh, children }: { me: AdminMe; refresh: () => void; children: ReactNode }) {
  const can = (permission: Permission) => me.permissions.includes(permission);
  return <Context.Provider value={{ me, can, refresh }}>{children}</Context.Provider>;
}

export function useAdminMe() {
  const value = useContext(Context);
  if (!value) throw new Error("useAdminMe must be used inside the admin area");
  return value;
}
