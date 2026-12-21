/*
| Where to go after login when the page asked for ?next=. Only a path inside this site is accepted, so a crafted link
| cannot send a freshly logged-in user to another website. Anything else returns null (use the default).
*/
export function safeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 200) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (/[\\\s\u0000-\u001f]/.test(raw)) return null; // backslash tricks ("/\evil.com"), spaces, control characters
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  return raw;
}
