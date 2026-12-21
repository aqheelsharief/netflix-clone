// One place for the API address. A value without the /api suffix is accepted and completed.
const raw = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api").trim().replace(/\/+$/, "");

export const API_BASE = raw.endsWith("/api") ? raw : `${raw}/api`;
