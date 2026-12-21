import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as D from "../lib/billing/dashboardState.ts";

const sub = (o = {}) => ({ status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: "2027-01-01", ...o });
const me = (s, ent = { inGrace: false }) => ({ subscription: s, pendingPlan: null, entitlement: ent });

test("nav dot: only while a payment is overdue", () => {
  assert.equal(D.isPaymentOverdue(me(sub())), false);
  assert.equal(D.isPaymentOverdue(me(sub({ status: "past_due" }))), true);
  assert.equal(D.isPaymentOverdue(me(sub(), { inGrace: true })), true);
  assert.equal(D.isPaymentOverdue(me(sub({ status: "canceled" }), { inGrace: true })), false);
  assert.equal(D.isPaymentOverdue(me(null)), false);
  assert.equal(D.isPaymentOverdue(null), false);
});

test("home strip: every condition must hold", () => {
  const base = { loggedIn: true, isAdmin: false, billingReady: true, allowed: false, inGrace: false, dismissed: false };
  assert.equal(D.shouldShowPlanStrip(base), true);
  for (const [k, v] of Object.entries({ loggedIn: false, isAdmin: true, billingReady: false, allowed: true, inGrace: true, dismissed: true })) {
    assert.equal(D.shouldShowPlanStrip({ ...base, [k]: v }), false, k);
  }
});

test("strip dismissal: remembered in session storage, a blocked storage never throws", () => {
  const mem = new Map();
  const ok = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(D.readStripDismissed(ok), false);
  D.writeStripDismissed(ok);
  assert.equal(D.readStripDismissed(ok), true);
  const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
  assert.equal(D.readStripDismissed(bad), false);
  assert.doesNotThrow(() => D.writeStripDismissed(bad));
  assert.equal(D.readStripDismissed(null), false);
});

// ---------- source lint (doc 5, 7.3 and 7.6): copy rules and render-time browser access ----------
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const UI = [...walk("components/billing"), ...walk("app/pricing"), ...walk("app/account/billing"), "components/billing/NoPlanStrip.tsx"].filter((f) => /\.tsx$/.test(f));
const COPY = ["lib/billing/dashboardState.ts", "lib/billing/planAction.ts", "lib/billing/planDisplay.ts", "lib/billing/billingErrors.ts", "lib/billing/playbackBlocked.ts", "lib/billing/receiptView.ts", "lib/billing/checkoutMachine.ts"];
const strings = (src) => [...src.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2].replace(/\$\{[^}]*\}/g, "")).filter((t) => /\s/.test(t));

test("copy: no 'Oops', no exclamation marks, no capital error codes in anything the user reads", () => {
  for (const f of [...UI, ...COPY]) {
    const src = readFileSync(f, "utf8");
    const noComments = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.ok(!/oops/i.test(noComments), `${f}: Oops`);
    for (const t of strings(noComments)) {
      assert.ok(!/[A-Za-z.]!(\s|$)/.test(t), `${f}: exclamation in "${t}"`);
      assert.ok(!/\b[A-Z]{3,}(_[A-Z]{2,})+\b/.test(t), `${f}: error code in text "${t}"`);
    }
    const jsxText = [...noComments.matchAll(/>([^<>{}\n]{3,})</g)].map((m) => m[1]);
    for (const t of jsxText) {
      assert.ok(!/[A-Za-z.]!(\s|$)/.test(t), `${f}: exclamation in JSX "${t}"`);
      assert.ok(!/\b[A-Z]{3,}(_[A-Z]{2,})+\b/.test(t), `${f}: error code in JSX "${t}"`);
    }
  }
});

test("copy: the user never sees the gateway's name outside the checkout plumbing", () => {
  for (const f of UI) {
    const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const t of strings(src)) if (!/^[a-z_.\/-]+$/.test(t)) assert.ok(!/razorpay/i.test(t), `${f}: "${t}"`);
  }
});

test("hydration: billing components touch window/document/storage only inside effects or handlers", () => {
  // Cheap rule: a top-level statement of a component body must not call these. We flag any line that uses them outside
  // an effect/handler context by checking the lines are indented deeper than a component body (>= 4 spaces) or in a hook callback.
  for (const f of UI) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/^\s*\/\/|^\s*\*|^\s*\/\*/.test(line)) return;
      if (/\b(localStorage|sessionStorage)\b/.test(line) && !/window\.(local|session)Storage/.test(line)) assert.fail(`${f}:${i + 1} bare storage access`);
      if (/^  (const|let) .*\b(window|document)\./.test(line)) assert.fail(`${f}:${i + 1} browser global during render`);
    });
  }
});

test("billing UI never logs, and never imports the dev API outside the sanctioned places", () => {
  const allowedDev = new Set(["components/billing/dev/DevToolsPanel.tsx", "components/billing/CheckoutModal.tsx"]);
  for (const f of [...UI, ...walk("lib/billing"), ...walk("hooks")].filter((x) => /\.(ts|tsx)$/.test(x))) {
    const src = readFileSync(f, "utf8");
    assert.ok(!/console\.(log|debug|info|warn|error)/.test(src), `${f}: console call`);
    if (/billingDevApi/.test(src)) assert.ok(allowedDev.has(f.replaceAll("\\", "/")), `${f}: imports billingDevApi`);
  }
});
