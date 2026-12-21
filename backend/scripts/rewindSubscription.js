// Usage:  npm run billing:rewind -- --email a@b.com --days 20 [--yes]
// Moves one subscription's billing period back in time (the same service method as POST /api/billing/simulate/advance),
// then runs the maintenance sweep, so grace and expiry can be seen at once. Simulated provider only.
import { isMain, runCli } from "./lib/billingCli.js";

export const USAGE = `Move a subscription's period back in time (simulated mode only).

  node scripts/rewindSubscription.js --email a@b.com --days 20 [--yes]

  --yes  actually do it (default is a dry run)
  note   the sweep that follows is global: any other overdue subscription is processed too`;

export const runRewind = async ({ flags, deps }) => {
  const { log } = deps;
  if (!flags.email) throw new Error("--email is required");
  if (!Number.isInteger(flags.days) || flags.days < 1 || flags.days > 400) throw new Error("--days must be a whole number from 1 to 400");
  const user = await deps.findUserByEmail(String(flags.email).trim().toLowerCase());
  if (!user) throw new Error(`No account with email ${flags.email}`);
  log(`will move ${user.email}'s billing period back ${flags.days} day(s), then run the sweep`);
  if (!flags.yes) {
    log("dry run: nothing changed. Add --yes to do it.");
    return null;
  }
  const state = await deps.advance({ userId: user._id, days: flags.days });
  log(`status now: ${state?.subscription?.status ?? "none"}, access allowed: ${state?.entitlement?.allowed ?? "?"}${state?.entitlement?.inGrace ? " (grace)" : ""}`);
  return state;
};

if (isMain(import.meta.url)) {
  await runCli({
    usage: USAGE,
    spec: { email: { type: "string" }, days: { type: "int" }, yes: { type: "boolean" } },
    main: async ({ flags, log }) => {
      const { env } = await import("../config/env.js");
      if (env.PAYMENT_MODE !== "simulated") throw new Error("Rewind only works with PAYMENT_MODE=simulated");
      const { getContainer } = await import("../services/billing/container.js");
      const { default: User } = await import("../models/User.js");
      await runRewind({
        flags,
        deps: { log, findUserByEmail: (email) => User.findOne({ email }).select("email").lean(), advance: (a) => getContainer().simulate.advance(a) },
      });
    },
  });
}
