// Usage:  npm run billing:seed-demo -- --yes
// Five demo accounts (demo-*@example.test) in five billing states, built through applyEvent so receipts are real.
// Simulated mode only, never in production. Re-running first removes the demo accounts it made earlier.
import { isMain, runCli } from "./lib/billingCli.js";
import { buildEvent, buildSweepEvent, insertIncomplete } from "./lib/syntheticEvents.js";

const DAY = 24 * 60 * 60 * 1000;
export const DEMO_PASSWORD = "Demo@12345";
export const DEMO_EMAIL_PATTERN = /^demo-[a-z0-9-]+@example\.test$/;

export const USAGE = `Create demo billing data for the reviewer (simulated mode, not production).

  node scripts/seedBillingDemo.js [--yes]

  creates: demo-basic, demo-premium (3 payments), demo-pastdue (inside grace), demo-expired, demo-cancelling
  login:   <email>@example.test with password ${DEMO_PASSWORD}
  --yes    actually do it (default is a dry run); re-running replaces earlier demo accounts`;

export const assertSeedAllowed = ({ paymentMode, nodeEnv }) => {
  if (nodeEnv === "production") throw new Error("Refusing to seed demo data with NODE_ENV=production");
  if (paymentMode !== "simulated") throw new Error("Demo data needs PAYMENT_MODE=simulated");
};

export const DEMO_ACCOUNTS = Object.freeze([
  { key: "basic", name: "Demo Basic", email: "demo-basic@example.test", plan: "basic" },
  { key: "premium", name: "Demo Premium", email: "demo-premium@example.test", plan: "premium" },
  { key: "pastdue", name: "Demo Past Due", email: "demo-pastdue@example.test", plan: "standard" },
  { key: "expired", name: "Demo Expired", email: "demo-expired@example.test", plan: "standard" },
  { key: "cancelling", name: "Demo Cancelling", email: "demo-cancelling@example.test", plan: "standard" },
]);

/*
  deps: container (createContainer with a clock we control: `clock.set(date)`), clock, userStore { removeDemo(), create({name,email}) -> {_id} }
*/
export const seedDemo = async ({ container, clock, userStore, startAt, log = () => {} }) => {
  const removed = await userStore.removeDemo();
  if (removed) log(`removed ${removed} earlier demo account(s)`);

  const plans = Object.fromEntries(await Promise.all(["basic", "standard", "premium"].map(async (c) => [c, await container.plans.findByCode(c)])));
  for (const [code, plan] of Object.entries(plans)) if (!plan) throw new Error(`Plan "${code}" is missing. Run npm run billing:seed-plans first.`);

  const T = startAt.getTime();
  const at = (days) => new Date(T + days * DAY);
  let n = 0;
  const created = [];

  const open = async (acct) => {
    const user = await userStore.create({ name: acct.name, email: acct.email });
    const plan = plans[acct.plan];
    clock.set(at(0));
    const sub = await insertIncomplete({ subscriptions: container.subscriptions, userId: user._id, plan, at: at(0), providerSubscriptionId: `sub_demo_${acct.key}` });
    created.push({ ...acct, userId: user._id, subId: sub._id });
    return { user, plan, sub };
  };
  const apply = async ({ when, type, sub, plan, start, end, pay = true, paidCount, status = "active", paymentStatus = "captured" }) => {
    clock.set(at(when));
    n += 1;
    await container.applyEvent({
      source: "script",
      event: buildEvent({
        type, eventId: `demo:${sub.providerSubscriptionId}:${n}`, at: at(when), sub, plan, start: at(start), end: at(end),
        paymentId: pay ? `pay_demo_${sub.providerSubscriptionId.slice(9)}_${n}` : null, invoiceId: type === "subscription.charged" ? `inv_demo_${n}` : null,
        paidCount, status, paymentStatus,
      }),
    });
  };

  // 1. Active Basic
  {
    const { sub, plan } = await open(DEMO_ACCOUNTS[0]);
    await apply({ when: -10, type: "subscription.activated", sub, plan, start: -10, end: 20, paidCount: 1 });
  }
  // 2. Active Premium with three payments
  {
    const { sub, plan } = await open(DEMO_ACCOUNTS[1]);
    await apply({ when: -65, type: "subscription.activated", sub, plan, start: -65, end: -35, paidCount: 1 });
    await apply({ when: -35, type: "subscription.charged", sub, plan, start: -35, end: -5, paidCount: 2 });
    await apply({ when: -5, type: "subscription.charged", sub, plan, start: -5, end: 25, paidCount: 3 });
  }
  // 3. Past due, inside the grace window: period ended yesterday, renewal payment just failed
  {
    const { sub, plan } = await open(DEMO_ACCOUNTS[2]);
    await apply({ when: -31, type: "subscription.activated", sub, plan, start: -31, end: -1, paidCount: 1 });
    await apply({ when: 0, type: "payment.failed", sub, plan, start: -1, end: 29, paidCount: 1, status: "pending", paymentStatus: "failed" });
  }
  // 4. Expired: lapsed long ago, then the sweep ended it
  {
    const { sub, plan } = await open(DEMO_ACCOUNTS[3]);
    await apply({ when: -70, type: "subscription.activated", sub, plan, start: -70, end: -40, paidCount: 1 });
    clock.set(at(0));
    const row = await container.subscriptions.findById(sub._id);
    await container.applyEvent({ source: "sweep", event: buildSweepEvent({ sub: row, action: "expire_past_due", at: at(0) }) });
  }
  // 5. Cancelling at period end (no gateway event exists for this, so the flag is set on the row directly)
  {
    const { sub, plan } = await open(DEMO_ACCOUNTS[4]);
    await apply({ when: -10, type: "subscription.activated", sub, plan, start: -10, end: 20, paidCount: 1 });
    const row = await container.subscriptions.findById(sub._id);
    const ok = await container.subscriptions.updateIfVersion(row._id, row.version, { cancelAtPeriodEnd: true, canceledAt: at(0) });
    if (!ok) throw new Error("Could not mark the demo subscription as cancelling");
  }

  const result = [];
  for (const c of created) {
    const s = await container.subscriptions.findById(c.subId);
    result.push({ email: c.email, status: s.status, cancelAtPeriodEnd: Boolean(s.cancelAtPeriodEnd), planCode: s.planCode });
  }
  return result;
};

if (isMain(import.meta.url)) {
  await runCli({
    usage: USAGE,
    refuseOutright: true,
    spec: { yes: { type: "boolean" } },
    main: async ({ flags, log }) => {
      const { env } = await import("../config/env.js");
      assertSeedAllowed({ paymentMode: env.PAYMENT_MODE, nodeEnv: process.env.NODE_ENV });
      log(`will create ${DEMO_ACCOUNTS.length} demo accounts (${DEMO_ACCOUNTS.map((a) => a.key).join(", ")}) and replace any earlier demo-* accounts`);
      if (!flags.yes) {
        log("dry run: nothing changed. Add --yes to do it.");
        return 0;
      }
      const { createContainer } = await import("../services/billing/container.js");
      const { default: User } = await import("../models/User.js");
      const { default: Subscription } = await import("../models/Subscription.js");
      const { default: Payment } = await import("../models/Payment.js");
      const { default: bcrypt } = await import("bcrypt");
      const startAt = new Date();
      let current = startAt;
      const clock = { set: (d) => void (current = d) };
      const container = createContainer({ now: () => new Date(current), queueEmail: async () => null }); // fake addresses: no mail
      const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
      const userStore = {
        removeDemo: async () => {
          const old = await User.find({ email: { $regex: "^demo-[a-z0-9-]+@example\\.test$" } }).select("_id").lean();
          const ids = old.map((u) => u._id);
          if (ids.length) {
            await Payment.deleteMany({ userId: { $in: ids } });
            await Subscription.deleteMany({ userId: { $in: ids } });
            await User.deleteMany({ _id: { $in: ids } });
          }
          return ids.length;
        },
        create: async ({ name, email }) => (await User.create({ name, email, password: passwordHash })).toObject(),
      };
      const rows = await seedDemo({ container, clock, userStore, startAt, log });
      for (const r of rows) log(`${r.email.padEnd(32)} ${r.planCode.padEnd(9)} ${r.status}${r.cancelAtPeriodEnd ? " (cancelling at period end)" : ""}`);
      log(`login with any of them, password: ${DEMO_PASSWORD}`);
      return 0;
    },
  });
}
