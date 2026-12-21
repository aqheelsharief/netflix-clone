export type PollOptions<T> = {
  intervalMs?: number;
  timeoutMs?: number;
  isDone: (result: T) => boolean;
  signal?: AbortSignal;
  /** Injected by tests. */
  now?: () => number;
};

export type PollOutcome<T> = { done: boolean; result: T | undefined; aborted: boolean; error: unknown };

/*
| Calls fn until isDone(result) is true, or the time runs out, or the signal aborts.
| Calls never overlap (the next one starts only after the previous finished, then one interval of waiting).
| An error thrown by fn counts as "not done yet" (a network blip must not end the wait); the last one is returned.
*/
export async function pollUntil<T>(fn: () => Promise<T>, options: PollOptions<T>): Promise<PollOutcome<T>> {
  const { intervalMs = 2000, timeoutMs = 60000, isDone, signal, now = Date.now } = options;
  const started = now();
  let result: T | undefined;
  let error: unknown = null;

  for (;;) {
    if (signal?.aborted) return { done: false, result, aborted: true, error };
    try {
      result = await fn();
      error = null;
      if (isDone(result)) return { done: true, result, aborted: false, error: null };
    } catch (e) {
      error = e;
    }
    if (signal?.aborted) return { done: false, result, aborted: true, error };
    if (now() - started + intervalMs > timeoutMs) return { done: false, result, aborted: false, error };
    const woke = await wait(intervalMs, signal);
    if (!woke) return { done: false, result, aborted: true, error };
  }
}

// Resolves true after the delay, false if the signal aborted first. Always clears its own timer and listener.
function wait(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
