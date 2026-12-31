// Usage:  npm run make-admin -- you@example.com [support|admin|superadmin]   (default: admin)
// The only way to create a superadmin. Signs the user out everywhere and writes an audit row.
import "dotenv/config";
import mongoose from "mongoose";
import User from "../models/User.js";
import { ROLES } from "../config/constants.js";
import { revokeAllForUser } from "../services/sessionService.js";
import { auditService } from "../services/auditService.js";

const email = process.argv[2]?.trim().toLowerCase();
const role = (process.argv[3] ?? ROLES.ADMIN).trim().toLowerCase();
const allowed = [ROLES.SUPPORT, ROLES.ADMIN, ROLES.SUPERADMIN];

if (!email || !allowed.includes(role)) {
  console.error(`Usage: npm run make-admin -- you@example.com [${allowed.join("|")}]`);
  process.exit(1);
}

try {
  await mongoose.connect(process.env.MONGO_URI);
  const user = await User.findOne({ email });
  if (!user) {
    console.error(`No user found with email ${email}. Register first.`);
    process.exitCode = 1;
  } else {
    const from = user.role;
    await User.updateOne({ _id: user._id }, { $set: { role } });
    await revokeAllForUser(user._id, { reason: "admin" });
    await auditService.record({
      actor: { id: user._id, email: user.email, role, ipMasked: "Unknown", userAgent: "scripts/make-admin.js" },
      action: "role.change", targetType: "user", targetId: user._id, targetLabel: user.email,
      meta: { from, to: role, via: "script" },
    });
    console.log(`${email}: ${from} -> ${role}. Log in again to see it.`);
  }
} finally {
  await mongoose.disconnect();
}
