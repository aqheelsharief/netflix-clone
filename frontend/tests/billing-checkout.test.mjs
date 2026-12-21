import test from "node:test";
import assert from "node:assert/strict";
import { createCheckoutMachine, DISMISSED_NOTE, SCRIPT_LOAD_MESSAGE } from "../lib/billing/checkoutMachine.ts";
import { createRazorpayLauncher, RAZORPAY_SCRIPT_URL } from "../lib/billing/razorpayLauncher.ts";
import { pollUntil } from "../lib/billing/pollUntil.ts";
import { describeBillingError } from "../lib/billing/billingErrors.ts";

const flush = () => new Promise((r) => setTimeout(r, 0));
const until = async (fn, ms = 500) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error("timeout waiting");
    await flush();
  }
};

const rzCheckout = (extra = {}) => ({ mode: "razorpay", keyId: "rzp_test_abc", subscriptionId: "sub_1", amountPaise: 29900, currency: "INR", name: "Netflix", description: "Standard", prefill: { name: "A", email: "a@b.c" }, ...extra });
const sub = (planCode = "standard", status = "active") => ({ id: "s", planCode, status });
const meOf = (planCode, status = "active") => ({ subscription: sub(planCode, status), plan: { code: planCode }, pendingPlan: null, entitlement: { allowed: true } });

// A fake window.Razorpay that records its options and lets the test fire events.
function fakeRazorpay({ loaded = true, scriptFails = false } = {}) {
  const f = { options: [], instances: [], injected: 0, present: loaded };
  const Ctor = function (o) {
    f.options.push(o);
    const inst = { handlers: {}, opened: 0, on(e, cb) { this.handlers[e] = cb; }, open() { this.opened++; } };
    f.instances.push(inst);
    return inst;
  };
  const env = {
    getRazorpay: () => (f.present ? Ctor : undefined),
    injectScript: async (url) => {
      f.injected++;
      f.url = url;
      if (scriptFails) throw new Error("x");
      f.present = true;
    },
  };
  f.launcher = createRazorpayLauncher(env);
  return f;
}

function build(over = {}) {
  const calls = { subscribe: 0, upgrade: 0, verify: [], getMe: 0, settled: [], sim: [] };
  const rz = over.rz ?? fakeRazorpay();
  const api = {
    subscribe: async (code) => { calls.subscribe++; await flush(); return { subscription: sub(code, "incomplete"), checkout: over.checkout ?? rzCheckout() }; },
    upgrade: async (code) => { calls.upgrade++; await flush(); return { checkout: over.checkout ?? rzCheckout({ subscriptionId: undefined, orderId: "order_1", amountPaise: 12345 }), paymentId: "pay_x", amountPaise: 12345, toPlanCode: code }; },
    verify: over.verify ?? (async (p) => { calls.verify.push(p); return { status: "active", subscription: sub("standard"), entitlement: { allowed: true } }; }),
    getMe: over.getMe ?? (async () => { calls.getMe++; return meOf("standard"); }),
  };
  const m = createCheckoutMachine({
    api,
    simulate: over.simulate ?? (async (a) => { calls.sim.push(a); return a.outcome === "success" ? { result: { razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_1", razorpay_signature: "sig_1" } } : { failure: { code: "X" } }; }),
    launcher: rz.launcher,
    config: { mode: over.mode ?? "razorpay" },
    request: over.request ?? { kind: "subscribe", planCode: "standard" },
    onSettled: (r) => calls.settled.push(r),
    poll: over.poll ?? pollUntil,
    describeError: describeBillingError,
    pollIntervalMs: 5,
    pollTimeoutMs: 60,
    ...over.deps,
  });
  return { m, calls, rz };
}
const paySuccess = (rz, extra = {}) => rz.options[0].handler({ razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_1", razorpay_signature: "sig_1", ...extra });

test("razorpay success: handler -> verify gets the 3 fields unchanged -> success only after server says active", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const { m, calls, rz } = build({ verify: async (p) => { calls0.push(p); await gate; return { status: "active", subscription: sub(), entitlement: null }; } });
  const calls0 = [];
  await m.pay();
  assert.equal(m.getState().phase, "awaiting");
  assert.equal(rz.options[0].key, "rzp_test_abc");
  assert.equal(rz.options[0].subscription_id, "sub_1");
  assert.equal(rz.instances[0].opened, 1);
  paySuccess(rz);
  assert.equal(m.getState().phase, "verifying");
  assert.equal(m.canClose(), false);
  assert.equal(calls.settled.length, 0, "gateway callback alone is not success");
  release();
  await until(() => m.getState().phase === "success");
  assert.deepEqual(calls0, [{ kind: "subscription", razorpay_payment_id: "pay_1", razorpay_subscription_id: "sub_1", razorpay_signature: "sig_1" }]);
  assert.equal(calls.settled.length, 1);
});

test("verify says processing -> polls /me -> success when subscription is active", async () => {
  let n = 0;
  const { m, calls, rz } = build({
    verify: async () => ({ status: "processing", subscription: null, entitlement: null }),
    getMe: async () => (++n < 3 ? meOf("standard", "incomplete") : meOf("standard")),
  });
  await m.pay();
  paySuccess(rz);
  await until(() => m.getState().phase === "confirming");
  assert.equal(m.canClose(), false);
  await until(() => m.getState().phase === "success");
  assert.equal(n, 3);
  assert.equal(calls.settled.length, 1);
});

test("polling that never succeeds ends in delayed; defaults are 2 s / 60 s", async () => {
  const seen = [];
  const { m, rz } = build({
    verify: async () => ({ status: "processing", subscription: null, entitlement: null }),
    poll: async (fn, o) => { seen.push(o); return { done: false, result: undefined, aborted: false, error: null }; },
    deps: { pollIntervalMs: undefined, pollTimeoutMs: undefined },
  });
  await m.pay();
  paySuccess(rz);
  await until(() => m.getState().phase === "delayed");
  assert.equal(seen[0].intervalMs, 2000);
  assert.equal(seen[0].timeoutMs, 60000);
  assert.equal(m.canClose(), true);
});

test("real polling loop times out into delayed", async () => {
  const { m, rz, calls } = build({
    verify: async () => ({ status: "processing", subscription: null, entitlement: null }),
    getMe: async () => meOf("standard", "incomplete"),
  });
  await m.pay();
  paySuccess(rz);
  await until(() => m.getState().phase === "delayed", 1000);
  assert.equal(calls.settled.length, 0);
});

test("payment.failed -> failed; Try again reopens the SAME checkout without a new subscribe", async () => {
  const { m, calls, rz } = build();
  await m.pay();
  rz.instances[0].handlers["payment.failed"]();
  assert.equal(m.getState().phase, "failed");
  m.retry();
  assert.equal(m.getState().phase, "awaiting");
  assert.equal(rz.instances.length, 2);
  assert.equal(rz.options[1].subscription_id, "sub_1");
  assert.equal(calls.subscribe, 1);
});

test("dismissing the window returns to idle with the note, nothing charged", async () => {
  const { m, rz } = build();
  await m.pay();
  rz.options[0].modal.ondismiss();
  assert.equal(m.getState().phase, "idle");
  assert.equal(m.getState().note, DISMISSED_NOTE);
  await m.pay();
  assert.equal(m.getState().phase, "awaiting");
  assert.equal(m.getState().note, null);
});

test("dismiss event after success is ignored", async () => {
  const { m, rz } = build();
  await m.pay();
  paySuccess(rz);
  await until(() => m.getState().phase === "success");
  rz.options[0].modal.ondismiss();
  assert.equal(m.getState().phase, "success");
});

test("script load failure: message, back to idle, no subscription created, still usable", async () => {
  const bad = fakeRazorpay({ loaded: false, scriptFails: true });
  const { m, calls } = build({ rz: bad });
  await m.pay();
  assert.equal(m.getState().phase, "idle");
  assert.equal(m.getState().note, SCRIPT_LOAD_MESSAGE);
  assert.equal(calls.subscribe, 0);
  await m.pay();
  assert.equal(bad.injected, 2, "a failed load is retried, not cached");
});

test("script is loaded lazily, once, from the Razorpay URL", async () => {
  const rz = fakeRazorpay({ loaded: false });
  assert.equal(rz.injected, 0);
  await Promise.all([rz.launcher.load(), rz.launcher.load()]);
  assert.equal(rz.injected, 1);
  assert.equal(rz.url, RAZORPAY_SCRIPT_URL);
});

test("double click on Pay makes one subscribe call", async () => {
  const { m, calls } = build();
  await Promise.all([m.pay(), m.pay(), m.pay()]);
  assert.equal(calls.subscribe, 1);
});

test("cannot close while creating or verifying", async () => {
  const { m, rz } = build({ verify: () => new Promise(() => {}) });
  const p = m.pay();
  assert.equal(m.getState().phase, "creating");
  assert.equal(m.canClose(), false);
  await p;
  assert.equal(m.canClose(), true);
  paySuccess(rz);
  assert.equal(m.canClose(), false);
});

test("create failure shows the app's own words (no gateway text)", async () => {
  const { m } = build();
  const err = Object.assign(new Error("boom"), { response: { status: 409, data: { code: "ALREADY_SUBSCRIBED", message: "gateway says no" } } });
  const m2 = createCheckoutMachine({ ...{}, api: { subscribe: async () => { throw err; } }, launcher: fakeRazorpay().launcher, config: { mode: "razorpay" }, request: { kind: "subscribe", planCode: "x" }, onSettled() {}, poll: pollUntil, describeError: describeBillingError });
  await m2.pay();
  assert.equal(m2.getState().phase, "error");
  assert.ok(!JSON.stringify(m2.getState().error).includes("gateway says no"));
  void m;
});

test("verify error -> error state, never success", async () => {
  const { m, rz, calls } = build({ verify: async () => { throw Object.assign(new Error("x"), { response: { status: 400, data: { code: "PAYMENT_VERIFICATION_FAILED" } } }); } });
  await m.pay();
  paySuccess(rz);
  await until(() => m.getState().phase === "error");
  assert.equal(calls.settled.length, 0);
});

test("simulated: success and failure; both go through the same verify step", async () => {
  const sim = { mode: "simulated", subscriptionId: "sub_1", amountPaise: 29900, currency: "INR", planName: "Standard" };
  const a = build({ mode: "simulated", checkout: sim });
  await a.m.pay();
  assert.equal(a.m.getState().phase, "awaiting");
  assert.equal(a.rz.options.length, 0, "no Razorpay window in simulated mode");
  await a.m.simulate("success", "delayed");
  await until(() => a.m.getState().phase === "success");
  assert.deepEqual(a.calls.sim, [{ target: "subscription", outcome: "success", webhook: "delayed" }]);
  assert.equal(a.calls.verify[0].razorpay_signature, "sig_1");

  const b = build({ mode: "simulated", checkout: sim });
  await b.m.pay();
  await b.m.simulate("failure");
  assert.equal(b.m.getState().phase, "failed");
  b.m.retry();
  assert.equal(b.m.getState().phase, "awaiting");
  assert.equal(b.calls.subscribe, 1);
});

test("simulated dialog closed -> idle with note", async () => {
  const { m } = build({ mode: "simulated", checkout: { mode: "simulated", subscriptionId: "s", amountPaise: 1, currency: "INR", planName: "x" } });
  await m.pay();
  m.dismissAwaiting();
  assert.equal(m.getState().phase, "idle");
  assert.equal(m.getState().note, DISMISSED_NOTE);
});

test("upgrade: uses the response amount, verifies as an order, success only when plan matches", async () => {
  let me = meOf("basic");
  const { m, calls, rz } = build({
    request: { kind: "upgrade", planCode: "premium" },
    verify: async (p) => { calls.verify.push(p); return { status: "processing", subscription: null, entitlement: null }; },
    getMe: async () => me,
  });
  await m.pay();
  assert.equal(calls.upgrade, 1);
  assert.equal(m.getState().amountPaise, 12345);
  assert.equal(rz.options[0].order_id, "order_1");
  assert.equal(rz.options[0].amount, 12345);
  rz.options[0].handler({ razorpay_payment_id: "pay_1", razorpay_order_id: "order_1", razorpay_signature: "sig_1" });
  await until(() => m.getState().phase === "confirming");
  await flush();
  assert.equal(m.getState().phase, "confirming", "active on the OLD plan is not success");
  assert.equal(calls.verify[0].kind, "order");
  me = meOf("premium");
  await until(() => m.getState().phase === "success");
});

test("upgrade: verify active but old plan in response still waits for /me", async () => {
  const { m, rz } = build({
    request: { kind: "upgrade", planCode: "premium" },
    verify: async () => ({ status: "active", subscription: sub("basic"), entitlement: null }),
    getMe: async () => meOf("basic"),
  });
  await m.pay();
  rz.options[0].handler({ razorpay_payment_id: "p", razorpay_order_id: "o", razorpay_signature: "s" });
  await until(() => m.getState().phase === "confirming");
  assert.notEqual(m.getState().phase, "success");
  m.destroy();
});

test("no secrets or payment ids in the machine state", async () => {
  const { m, rz } = build({ verify: async () => ({ status: "processing", subscription: null, entitlement: null }), getMe: async () => meOf("x", "incomplete") });
  await m.pay();
  paySuccess(rz);
  await until(() => m.getState().phase === "confirming");
  const dump = JSON.stringify(m.getState());
  for (const v of ["pay_1", "sig_1", "sub_1", "rzp_test_abc"]) assert.ok(!dump.includes(v), v);
  m.destroy();
});
