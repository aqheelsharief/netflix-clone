import { Badge } from "@/components/admin/ui";
import type { Role } from "@/lib/roles";

export const RoleBadge = ({ role }: { role: Role }) => <Badge tone={role === "user" ? "grey" : "blue"}>{role}</Badge>;
export const StatusBadge = ({ active }: { active: boolean }) => <Badge tone={active ? "green" : "red"}>{active ? "Active" : "Deactivated"}</Badge>;
