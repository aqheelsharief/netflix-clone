import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

// The JWT carries the session id (`sid`). `protect` looks that session up on every
// request, so revoking the session kills the token immediately. The token itself is
// never stored or logged. Expiry matches the session (SESSION_TTL_DAYS).
const generateToken = (userId, sid) =>
  jwt.sign({ userId: String(userId), sid }, env.JWT_SECRET, {
    expiresIn: `${env.SESSION_TTL_DAYS}d`,
  });

export default generateToken;
