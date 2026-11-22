import crypto from "node:crypto";
import net from "node:net";
import { UAParser } from "ua-parser-js";
import geoip from "geoip-lite";

const UA_MAX = 300;

// "::ffff:1.2.3.4" -> "1.2.3.4"
const normalizeIp = (ip) => {
  if (typeof ip !== "string") return "";
  const trimmed = ip.trim();
  return trimmed.toLowerCase().startsWith("::ffff:") && net.isIPv4(trimmed.slice(7))
    ? trimmed.slice(7)
    : trimmed;
};

// Express resolves the real client IP from X-Forwarded-For when "trust proxy" is
// set (see app.js), so we only ever read req.ip and never parse headers by hand.
export const getClientIp = (req) => normalizeIp(req?.ip || req?.socket?.remoteAddress || "");

export const isPrivateIp = (rawIp) => {
  const ip = normalizeIp(rawIp);
  if (!ip) return true; // unknown: never treat as a real location
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT
    );
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    const first = Number.parseInt(lower.split(":")[0] || "0", 16);
    // fc00::/7 (unique local) and fe80::/10 (link-local)
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return true;
};

const ipv6Groups = (ip, n) => {
  const head = ip.split("::")[0];
  return head
    .split(":")
    .filter((g) => g !== "")
    .slice(0, n);
};

// 203.0.113.9 -> "203.0.*.*"   |   2001:db8:abcd::1 -> "2001:db8:*"
export const maskIp = (rawIp) => {
  const ip = normalizeIp(rawIp);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".");
    return `${a}.${b}.*.*`;
  }
  if (net.isIPv6(ip)) {
    return `${ipv6Groups(ip, 2).join(":")}:*`;
  }
  return "Unknown";
};

// Coarse network id used for "new network" detection, so a dynamic IP that stays
// inside the same ISP block does not count as new. IPv4: first two octets,
// IPv6: first three groups.
export const ipPrefixOf = (rawIp) => {
  const ip = normalizeIp(rawIp);
  if (net.isIPv4(ip)) return ip.split(".").slice(0, 2).join(".");
  if (net.isIPv6(ip)) return ipv6Groups(ip, 3).join(":");
  return "";
};

export const parseUserAgent = (uaString) => {
  const ua = typeof uaString === "string" ? uaString.slice(0, 500) : "";
  const result = UAParser(ua);
  const browser = result.browser?.name || "";
  const os = result.os?.name || "";
  const type = result.device?.type;

  let deviceType = "other";
  if (type === "mobile" || type === "tablet") deviceType = type;
  else if (browser || os) deviceType = "desktop";

  let deviceLabel = "Unknown device";
  if (browser && os) deviceLabel = `${browser} on ${os}`;
  else if (browser || os) deviceLabel = browser || os;

  return { browser: browser || "Unknown", os: os || "Unknown", deviceType, deviceLabel };
};

export const lookupGeo = (rawIp) => {
  const ip = normalizeIp(rawIp);
  if (isPrivateIp(ip)) return { country: null, city: null, location: "Local network" };
  let hit = null;
  try {
    hit = geoip.lookup(ip);
  } catch {
    hit = null;
  }
  if (!hit?.country) return { country: null, city: null, location: "Unknown" };
  const city = hit.city || null;
  return {
    country: hit.country,
    city,
    location: city ? `${city}, ${hit.country}` : hit.country,
  };
};

// Intentionally ignores browser/OS VERSIONS, so a Chrome update never looks like a new device.
export const fingerprintOf = ({ browser, os, deviceType }) =>
  crypto
    .createHash("sha256")
    .update(`${browser || ""}|${os || ""}|${deviceType || ""}`.toLowerCase())
    .digest("hex")
    .slice(0, 16);

// Everything we know about the caller, in one object.
export const describeClient = (req) => {
  const ip = getClientIp(req);
  const ua = parseUserAgent(req?.headers?.["user-agent"]);
  const geo = lookupGeo(ip);
  return {
    ip,
    ipMasked: maskIp(ip),
    ipPrefix: ipPrefixOf(ip),
    isPrivateIp: isPrivateIp(ip),
    ...ua,
    ...geo,
    fingerprint: fingerprintOf(ua),
    userAgent: String(req?.headers?.["user-agent"] || "").slice(0, UA_MAX),
  };
};
