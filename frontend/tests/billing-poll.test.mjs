import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { pollUntil } from "../lib/billing/pollUntil.ts";

const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setImmediate(r)); };
const withTimers = async (body) => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try { await body(); } finally { mock.timers.reset(); }
};

test("pollUntil: returns as soon as isDone is true, without waiting a whole interval", async () => {
  await withTimers(async () => {
    let calls = 0;
    const p = pollUntil(async () => ++calls, { intervalMs: 2000, timeoutMs: 60000, isDone: (n) => n >= 3 });
    await flush();
    assert.equal(calls, 1);
    mock.timers.tick(2000); await flush();
    assert.equal(calls, 2);
    mock.timers.tick(2000); await flush();
    const out = await p;
    assert.deepEqual({ done: out.done, result: out.result, aborted: out.aborted }, { done: true, result: 3, aborted: false });
  });
});

test("pollUntil: gives up at the timeout and returns the last result", async () => {
  await withTimers(async () => {
    let calls = 0;
    const p = pollUntil(async () => ++calls, { intervalMs: 2000, timeoutMs: 6000, isDone: () => false });
    for (let i = 0; i < 6; i += 1) { await flush(); mock.timers.tick(2000); }
    const out = await p;
    assert.equal(out.done, false);
    assert.equal(out.aborted, false);
    assert.ok(calls >= 3 && calls <= 4, `calls ${calls}`);
    assert.equal(out.result, calls);
  });
});

test("pollUntil: an abort stops it at once and no further call is made", async () => {
  await withTimers(async () => {
    const ac = new AbortController();
    let calls = 0;
    const p = pollUntil(async () => ++calls, { intervalMs: 2000, timeoutMs: 60000, isDone: () => false, signal: ac.signal });
    await flush();
    ac.abort();
    const out = await p;
    assert.equal(out.aborted, true);
    assert.equal(out.done, false);
    mock.timers.tick(60000); await flush();
    assert.equal(calls, 1);
  });
});

test("pollUntil: an already-aborted signal makes no call", async () => {
  const ac = new AbortController();
  ac.abort();
  let calls = 0;
  const out = await pollUntil(async () => ++calls, { isDone: () => true, signal: ac.signal });
  assert.equal(calls, 0);
  assert.equal(out.aborted, true);
});

test("pollUntil: calls never overlap, even when one is slower than the interval", async () => {
  await withTimers(async () => {
    let running = 0, max = 0, calls = 0;
    const releases = [];
    const fn = () => { calls += 1; running += 1; max = Math.max(max, running); return new Promise((res) => releases.push(() => { running -= 1; res(calls); })); };
    const p = pollUntil(fn, { intervalMs: 1000, timeoutMs: 20000, isDone: (n) => n >= 3 });
    await flush();
    mock.timers.tick(5000); await flush(); // five intervals pass while the first call is still pending
    assert.equal(calls, 1);
    releases.shift()(); await flush();
    mock.timers.tick(1000); await flush();
    releases.shift()(); await flush();
    mock.timers.tick(1000); await flush();
    releases.shift()();
    const out = await p;
    assert.equal(out.done, true);
    assert.equal(max, 1);
  });
});

test("pollUntil: a failing call is 'not done yet', and the last error is reported at the end", async () => {
  await withTimers(async () => {
    let calls = 0;
    const p = pollUntil(async () => { calls += 1; if (calls < 3) throw new Error("blip"); return "ok"; }, { intervalMs: 1000, timeoutMs: 30000, isDone: (r) => r === "ok" });
    for (let i = 0; i < 4; i += 1) { await flush(); mock.timers.tick(1000); }
    const out = await p;
    assert.equal(out.done, true);
    assert.equal(out.error, null);

    const q = pollUntil(async () => { throw new Error("down"); }, { intervalMs: 1000, timeoutMs: 2000, isDone: () => true });
    for (let i = 0; i < 4; i += 1) { await flush(); mock.timers.tick(1000); }
    const bad = await q;
    assert.equal(bad.done, false);
    assert.equal(bad.error.message, "down");
  });
});
