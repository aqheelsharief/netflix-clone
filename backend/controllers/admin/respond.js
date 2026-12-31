import { actorFrom } from "../../services/auditService.js";

export const actorOf = actorFrom;
export const item = (res, value, extra = {}) => res.json({ success: true, ...extra, item: value });
export const items = (res, value) => res.json({ success: true, items: value });
