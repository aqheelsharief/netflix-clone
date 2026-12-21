// Usage:  npm run billing:grant -- --plan standard --all [--yes] [--email-users]
//         npm run billing:grant -- --plan standard --email a@b.com --yes
// Gives existing accounts a subscription so nobody is locked out after Task 4 ships.
// Dry run unless --yes. Skips users who already have a live subscription, so running it twice grants once.
import { isMain, runCli } from "./lib/billingCli.js";
import { buildEvent, insertIncomplete } from "./lib/syntheticEvents.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const USAGE = `Grant a plan to existing accounts (free, simulated provider, one year).

  node scripts/grantPlan.js --plan <basic|standard|premium> (--all | --email a@b.com) [--yes] [--email-users]

  --plan         plan code to grant (required)
  --all          every active account without a live subscription
  --email        one account
  --yes          actually do it (default is a dry run that changes nothing)
  --email-users  also send the normal subscription emails (default: no emails)
  --allow-production  required when NODE_ENV=production`;

export const selectUsersToGrant = ({ users, liveUserIds }) =>
  users.filter((u) => u.isActive !== false && !liveUserIds.has(String(u._id)));

/*
  deps: findUsers({email}) -> [{_id,name,email,isActive}], findLiveUserIds(ids) -> Set<string>,
        findPlan(code), grantOne({user, plan}) -> void (throws on failure), log
*/
export const runGrant = async ({ flags, deps }) => {
  const { log } = deps;
  if (!flags.plan) throw new Error("--plan is required");
  if (!flags.all && !flags.email) throw new Error("Pass --all or --email a@b.com");
  if (flags.all && flags.email) throw new Error("Use --all or --email, not both");
  const plan = await deps.findPlan(flags.plan);
  if (!plan) throw new Error(`Unknown plan "${flags.plan}"`);

  const users = await deps.findUsers({ email: flags.all ? null : String(flags.email).trim().toLowerCase() });
  if (!flags.all && users.length === 0) throw new Error(`No account with email ${flags.email}`);
  const liveUserIds = await deps.findLiveUserIds(users.map((u) => u._id));
  const selected = selectUsersToGrant({ users, liveUserIds });
  const skipped = users.length - selected.length;

  log(`will grant ${plan.name} to ${selected.length} user(s) (${skipped} skipped: already subscribed or inactive)`);
  if (!flags.yes) {
    log("dry run: nothing changed. Add --yes to do it.");
    return { selected: selected.length, skipped, granted: 0, failed: 0 };
  }
  let granted = 0;
  let failed = 0;
  for (const user of selected) {
    try {
      await deps.grantOne({ user, plan });
      granted += 1;
    } catch (error) {
      failed += 1;
      log(`failed for ${user.email}: ${String(error?.message ?? error).slice(0, 120)}`);
    }
  }
  log(`granted ${granted}, failed ${failed}, skipped ${skipped}`);
  return { selected: selected.length, skipped, granted, failed };
};

// One user: local row first, then the synthetic activation through applyEvent (no payment, so no receipt for free access).
export const grantOneWith = ({ container, now = () => new Date() }) => async ({ user, plan }) => {
  const at = now();
  const row = await insertIncomplete({
    subscriptions: container.subscriptions, userId: user._id, plan, at,
    providerSubscriptionId: `sub_grant_${String(user._id)}`,
  });
  try {
    await container.applyEvent({
      source: "script",
      event: buildEvent({
        type: "subscription.activated", eventId: `grant:${row._id}`, at, sub: row, plan,
        start: at, end: new Date(at.getTime() + 365 * DAY_MS),
      }),
    });
  } catch (error) {
    // Do not leave a half-made live row that would block the user from subscribing.
    await container.subscriptions.updateIfVersion(row._id, row.version ?? 0, { status: "canceled", isLive: false, endedAt: at, canceledAt: at }).catch(() => {});
    throw error;
  }
};

if (isMain(import.meta.url)) {
  await runCli({
    usage: USAGE,
    spec: { plan: { type: "string" }, all: { type: "boolean" }, email: { type: "string" }, yes: { type: "boolean" }, "email-users": { type: "boolean" }, "no-email": { type: "boolean" } },
    main: async ({ flags, log }) => {
      const { env } = await import("../config/env.js");
      const { createContainer } = await import("../services/billing/container.js");
      const { default: User } = await import("../models/User.js");
      const { default: Subscription } = await import("../models/Subscription.js");
      if (env.PAYMENT_MODE !== "simulated") log("warning: PAYMENT_MODE is not simulated; granted subscriptions use the simulated provider and the gateway will not know them.");
      const sendEmails = Boolean(flags["email-users"]) && !flags["no-email"];
      const container = createContainer(sendEmails ? {} : { queueEmail: async () => null });
      await runGrant({
        flags,
        deps: {
          log,
          findPlan: (code) => container.plans.findByCode(code),
          findUsers: ({ email }) => User.find(email ? { email } : {}).select("name email isActive").lean(),
          findLiveUserIds: async (ids) => new Set((await Subscription.find({ userId: { $in: ids }, isLive: true }).select("userId").lean()).map((s) => String(s.userId))),
          grantOne: grantOneWith({ container }),
        },
      });
    },
  });
}
