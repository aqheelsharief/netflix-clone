// Safety net: keys that must never appear in any admin response.
const FORBIDDEN = /^(password|passwordHash|hash|salt|token|accessToken|refreshToken|jwt|secret|sid|ip|fingerprint|jti|resetToken|securityToken|authorization|cookie|signature|cardNumber|cvv)$/i;

export const findForbiddenKeys = (value, path = "", seen = new Set()) => {
  if (!value || typeof value !== "object" || value instanceof Date || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([key, child]) => {
    const here = path ? `${path}.${key}` : key;
    return [...(FORBIDDEN.test(key) ? [here] : []), ...findForbiddenKeys(child, here, seen)];
  });
};
