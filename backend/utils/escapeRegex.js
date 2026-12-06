// Turns user text into a literal pattern: "a.b*" matches exactly "a.b*", never "a-anything".
// Use it before building a RegExp from a search box (stops regex injection and ReDoS).
export const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export default escapeRegex;
