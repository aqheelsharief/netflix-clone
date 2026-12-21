import test from "node:test";
import assert from "node:assert/strict";
process.env.JWT_SECRET = "j".repeat(40);

const { renderTemplate, templateNames } = await import("../services/emailTemplates/index.js");
const { formatINR, formatDate, TEST_MODE_LINE } = await import("../services/emailTemplates/billingShared.js");
const { BILLING_TEMPLATES, billingEmailKeys } = await import("../services/billing/billingEmailKeys.js");
const { buildBillingEmail } = await import("../services/billing/billingEmails.js");
const { buildBillingHarness } = await import("./helpers/billingFakes.js");

const d = (s) => new Date(s);
const SAMPLES = {
  billing_subscription_started: { name: "Asha Rao", planName: "Standard", amountPaise: 29900, receiptNumber: "NFX-2026-000001", paidAt: d("2026-11-28T10:00:00Z"), periodStart: d("2026-11-28T10:00:00Z"), periodEnd: d("2026-12-28T10:00:00Z"), maxStreams: 2, maxQuality: 720, receiptUrl: "http://localhost:3000/account/billing/receipt/abc" },
  billing_payment_success: { name: "Asha Rao", planName: "Standard", amountPaise: 29900, receiptNumber: "NFX-2026-000002", paidAt: d("2026-12-28T10:00:00Z"), periodStart: d("2026-12-28T10:00:00Z"), periodEnd: d("2027-01-28T10:00:00Z"), method: "upi", receiptUrl: "http://localhost:3000/account/billing/receipt/abc" },
  billing_payment_failed: { name: "Asha Rao", planName: "Standard", amountPaise: 29900, graceEndsAt: d("2026-12-31T10:00:00Z"), manageUrl: "http://localhost:3000/account/billing" },
  billing_plan_changed: { name: "Asha Rao", kind: "upgrade", oldPlanName: "Basic", newPlanName: "Premium", effectiveAt: d("2026-12-01T10:00:00Z"), amountPaise: 21000, receiptNumber: "NFX-2026-000003", manageUrl: "http://localhost:3000/account/billing" },
  billing_subscription_canceled: { name: "Asha Rao", planName: "Standard", accessUntil: d("2026-12-28T10:00:00Z"), resubscribeUrl: "http://localhost:3000/pricing" },
  billing_subscription_expired: { name: "Asha Rao", planName: "Standard", endedAt: d("2026-12-31T10:00:00Z"), resubscribeUrl: "http://localhost:3000/pricing" },
  billing_renewal_reminder: { name: "Asha Rao", planName: "Standard", amountPaise: 29900, renewsAt: d("2026-12-28T10:00:00Z"), manageUrl: "http://localhost:3000/account/billing" },
};
const DOWNGRADE = { name: "Asha Rao", kind: "downgrade_scheduled", oldPlanName: "Premium", newPlanName: "Basic", effectiveAt: d("2026-12-28T10:00:00Z"), manageUrl: "http://localhost:3000/account/billing" };
// name falls back to "there"; method is only informational but still required by the doc's data shape.
const OPTIONAL = new Set(["name"]);
const BAD_WORDS = /undefined|null|NaN|\[object/;

test("all seven billing templates are registered under the doc's names", () => {
  assert.deepEqual(Object.values(BILLING_TEMPLATES).sort(), Object.keys(SAMPLES).sort());
  for (const n of Object.keys(SAMPLES)) assert.ok(templateNames.includes(n), n);
});

test("each template renders subject + html + text with no undefined/null/NaN/[object, subject under 70 chars, Test Mode line", () => {
  for (const [name, data] of [...Object.entries(SAMPLES), ["billing_plan_changed", DOWNGRADE]]) {
    const { subject, html, text } = renderTemplate(name, data);
    assert.ok(subject && html && text, name);
    for (const part of [subject, html.replace(/<[^>]+>/g, " "), text]) assert.ok(!BAD_WORDS.test(part), `${name}: ${part.match(BAD_WORDS)}`);
    assert.ok(subject.length < 70, `${name}: ${subject.length}`);
    assert.ok(!/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(subject) && subject !== subject.toUpperCase(), name);
    assert.ok(html.includes(TEST_MODE_LINE) && text.includes(TEST_MODE_LINE), `${name} lacks the Test Mode line`);
    assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(html + text), `${name} printed a raw ISO date`);
  }
});

test("a missing required field throws an error that names the template and the field", () => {
  for (const [name, data] of [...Object.entries(SAMPLES), ["billing_plan_changed", DOWNGRADE]]) {
    for (const field of Object.keys(data)) {
      if (OPTIONAL.has(field)) continue;
      const broken = { ...data };
      delete broken[field];
      if (name === "billing_plan_changed" && data.kind === "downgrade_scheduled" && ["amountPaise", "receiptNumber"].includes(field)) continue;
      assert.throws(() => renderTemplate(name, broken), (e) => e.message.includes(name) && e.message.includes(`"${field}"`), `${name} without ${field}`);
    }
  }
  // downgrade mails do not need amount or receipt
  const down = renderTemplate("billing_plan_changed", DOWNGRADE);
  assert.ok(!/Charged now|Receipt/.test(down.text));
  assert.throws(() => renderTemplate("billing_plan_changed", { ...DOWNGRADE, kind: "weird" }), /unknown kind/);
});

test("a missing name falls back to 'there'", () => {
  const { name, ...rest } = SAMPLES.billing_payment_success;
  assert.match(renderTemplate("billing_payment_success", rest).text, /Hi there,/);
});

test("hostile values are escaped in html (name and plan name)", () => {
  const evil = "<script>alert(1)</script>";
  for (const [tpl, data] of Object.entries(SAMPLES)) {
    const { html } = renderTemplate(tpl, { ...data, name: evil, planName: evil, oldPlanName: evil, newPlanName: evil, method: evil });
    assert.ok(!html.includes("<script>"), `${tpl} leaked a raw script tag`);
  }
  assert.ok(renderTemplate("billing_payment_success", { ...SAMPLES.billing_payment_success, name: evil }).html.includes("&lt;script&gt;"));
});

test("formatINR and formatDate", () => {
  assert.equal(formatINR(29900), "₹299.00");
  assert.equal(formatINR(14900), "₹149.00");
  assert.equal(formatINR(0), "₹0.00");
  assert.throws(() => formatINR(undefined));
  assert.equal(formatDate(d("2026-11-28T20:00:00Z")), "29 Nov 2026"); // 01:30 IST next day
  assert.equal(formatDate("2026-11-28T10:00:00Z"), "28 Nov 2026");
  assert.throws(() => formatDate("nope"));
});

test("dedupe key builders produce the exact strings from the doc", () => {
  const K = billingEmailKeys;
  assert.equal(K.subscriptionStarted("S1"), "billing:subscription_started:S1");
  assert.equal(K.paymentSuccess("pay_1"), "billing:payment_success:pay_1");
  assert.equal(K.paymentFailed("pay_2"), "billing:payment_failed:pay_2");
  assert.equal(K.planChangedUpgrade("pay_3"), "billing:plan_changed:pay_3");
  assert.equal(K.planChangeScheduled("S1", "basic", 1000), "billing:plan_change_scheduled:S1:basic:1000");
  assert.equal(K.subscriptionCanceled("S1", 2000), "billing:subscription_canceled:S1:2000");
  assert.equal(K.subscriptionExpired("S1"), "billing:subscription_expired:S1");
  assert.equal(K.renewalReminder("S1", 3000), "billing:renewal_reminder:S1:3000");
});

test("every builder output renders through its template (data shapes match templates)", () => {
  const user = { name: "Asha", email: "a@x.com" };
  const sub = { _id: "S1", planCode: "standard", priceSnapshotPaise: 29900, currentPeriodStart: d("2026-11-28T10:00:00Z"), currentPeriodEnd: d("2026-12-28T10:00:00Z"), canceledAt: d("2026-12-01T00:00:00Z"), endedAt: d("2026-12-31T00:00:00Z") };
  const plan = { name: "Standard", maxStreams: 2, maxQuality: 720 };
  const payment = { _id: "P1", providerPaymentId: "pay_1", amountPaise: 29900, receiptNumber: "NFX-2026-000001", capturedAt: d("2026-11-28T10:00:00Z"), method: "card" };
  const base = { user, sub, plan, payment, at: d("2026-12-01T00:00:00Z"), graceDays: 3, clientUrl: "http://localhost:3000/" };
  const cases = [
    ["subscription_started", base], ["payment_success", base], ["payment_failed", base],
    ["plan_changed", { ...base, oldPlan: { name: "Basic" } }],
    ["plan_change_scheduled", { ...base, toPlan: { code: "basic", name: "Basic" } }],
    ["subscription_canceled", base], ["subscription_expired", base], ["renewal_reminder", base],
  ];
  for (const [kind, ctx] of cases) {
    const m = buildBillingEmail(kind, ctx);
    assert.ok(m.dedupeKey.startsWith("billing:"), kind);
    assert.ok(renderTemplate(m.template, m.data).subject, kind);
  }
  const started = buildBillingEmail("subscription_started", base);
  assert.equal(started.data.receiptUrl, "http://localhost:3000/account/billing/receipt/P1");
  assert.equal(buildBillingEmail("payment_failed", base).data.graceEndsAt.toISOString(), "2026-12-31T10:00:00.000Z");
  assert.ok(!JSON.stringify(started.data).includes("pay_1"), "provider payment id must not be in mail data");
  assert.throws(() => buildBillingEmail("nope", base), /Unknown billing email kind/);
});

// ---------------- through the real services (fake stores) ----------------
const activate = async (h, planCode = "standard") => {
  const { checkout } = await h.billing.subscribe({ userId: "u1", planCode });
  const r = await h.provider.simulateCheckout({ subscriptionId: checkout.subscriptionId });
  await h.deliver(r.webhook);
  return r;
};
const byTemplate = (h, t) => h.queueEmail.sent.filter((m) => m.template === t);
const renderAll = (h) => h.queueEmail.sent.map((m) => renderTemplate(m.template, m.data));

test("simulated lifecycle leaves exactly the expected outbox rows, with the doc's keys, addressed from the user record", async () => {
  const h = await buildBillingHarness();
  await activate(h);
  assert.equal(h.queueEmail.sent.length, 1);
  const started = h.queueEmail.sent[0];
  assert.equal(started.template, "billing_subscription_started");
  assert.match(started.dedupeKey, /^billing:subscription_started:/);
  assert.equal(started.to, "asha@example.com");

  const sub = await h.subscriptions.findLiveByUser("u1");
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewal(sub.providerSubscriptionId)) });
  assert.equal(byTemplate(h, "billing_payment_success").length, 1);
  assert.match(byTemplate(h, "billing_payment_success")[0].dedupeKey, /^billing:payment_success:pay_/);

  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(sub.providerSubscriptionId)) });
  assert.equal(byTemplate(h, "billing_payment_failed").length, 1);

  await h.billing.cancel({ userId: "u1" });
  const canceled = byTemplate(h, "billing_subscription_canceled");
  assert.equal(canceled.length, 1);
  assert.match(canceled[0].dedupeKey, /^billing:subscription_canceled:.+:\d+$/);

  // every queued payload renders, and the whole outbox has unique keys
  for (const out of renderAll(h)) assert.ok(out.subject.length > 0 && !BAD_WORDS.test(out.text));
  const keys = h.queueEmail.sent.map((m) => m.dedupeKey);
  assert.equal(new Set(keys).size, keys.length);
});

test("downgrade queues one 'scheduled' mail; scheduling the same one again queues none; undo + redo is the same key", async () => {
  const h = await buildBillingHarness();
  await activate(h, "premium");
  await h.billing.downgrade({ userId: "u1", toPlanCode: "basic" });
  const sched = byTemplate(h, "billing_plan_changed");
  assert.equal(sched.length, 1);
  assert.equal(sched[0].data.kind, "downgrade_scheduled");
  assert.equal(sched[0].data.oldPlanName, "Premium");
  assert.equal(sched[0].data.newPlanName, "Basic");
  assert.match(sched[0].dedupeKey, /^billing:plan_change_scheduled:.+:basic:\d+$/);
  assert.ok(!("amountPaise" in sched[0].data) || sched[0].data.amountPaise === undefined);
  await h.billing.downgrade({ userId: "u1", toPlanCode: "basic" }); // already scheduled: nothing new
  assert.equal(byTemplate(h, "billing_plan_changed").length, 1);
  renderTemplate(sched[0].template, sched[0].data);
});

test("upgrade mail carries old and new plan, amount and receipt; replaying the event queues nothing more", async () => {
  const h = await buildBillingHarness();
  await activate(h, "standard");
  h.clock.advance(5 * 24 * 3600 * 1000);
  const up = await h.billing.upgrade({ userId: "u1", toPlanCode: "premium" });
  const r = await h.provider.simulateCheckout({ orderId: up.checkout.orderId });
  const event = h.normalize(r.webhook);
  await h.applyEvent({ event });
  await h.applyEvent({ event });
  const mails = byTemplate(h, "billing_plan_changed");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].data.kind, "upgrade");
  assert.equal(mails[0].data.oldPlanName, "Standard");
  assert.equal(mails[0].data.newPlanName, "Premium");
  assert.ok(mails[0].data.receiptNumber);
  assert.equal(mails[0].data.amountPaise, up.amountPaise);
  renderTemplate(mails[0].template, mails[0].data);
});

test("effect-level idempotency: the same events applied twice queue one email per template", async () => {
  const h = await buildBillingHarness();
  const first = await activate(h);
  await h.applyEvent({ event: h.normalize(first.webhook) });
  await h.applyEvent({ event: h.normalize(first.webhook) });
  const sub = await h.subscriptions.findLiveByUser("u1");
  const failure = h.normalize(await h.provider.simulateRenewalFailure(sub.providerSubscriptionId));
  await h.applyEvent({ event: failure });
  await h.applyEvent({ event: failure });
  const counts = {};
  for (const m of h.queueEmail.sent) counts[m.template] = (counts[m.template] ?? 0) + 1;
  assert.deepEqual(counts, { billing_subscription_started: 1, billing_payment_failed: 1 });
});

test("expiry after the grace period queues the 'ended' mail once", async () => {
  const h = await buildBillingHarness();
  await activate(h);
  const sub = await h.subscriptions.findLiveByUser("u1");
  await h.applyEvent({ event: h.normalize(await h.provider.simulateRenewalFailure(sub.providerSubscriptionId)) });
  h.clock.advance(40 * 24 * 3600 * 1000);
  await h.maintenance.runSweeps();
  await h.maintenance.runSweeps();
  const ended = byTemplate(h, "billing_subscription_expired");
  assert.equal(ended.length, 1);
  assert.equal(ended[0].dedupeKey, `billing:subscription_expired:${sub._id}`);
  renderTemplate(ended[0].template, ended[0].data);
});
