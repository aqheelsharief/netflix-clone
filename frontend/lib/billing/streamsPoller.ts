/*
| Calls `load` now and then every `intervalMs`, but only while the tab is visible (doc 5, 4.6).
| Hidden tab: the timer is cleared, nothing is requested. Visible again: load right away and resume.
| Loads never overlap: the next wait starts after the previous load finished.
*/
export type VisibilitySource = { isVisible: () => boolean; onChange: (cb: () => void) => () => void };

export const browserVisibility = (): VisibilitySource => ({
  isVisible: () => document.visibilityState === "visible",
  onChange: (cb) => {
    document.addEventListener("visibilitychange", cb);
    return () => document.removeEventListener("visibilitychange", cb);
  },
});

export function createStreamsPoller({ load, intervalMs = 15_000, visibility }: { load: () => Promise<unknown>; intervalMs?: number; visibility: VisibilitySource }) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let inFlight = false;
  let off: (() => void) | null = null;

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const schedule = () => {
    clear();
    if (running && visibility.isVisible()) timer = setTimeout(tick, intervalMs);
  };
  const tick = async () => {
    timer = null;
    if (!running || !visibility.isVisible() || inFlight) return schedule();
    inFlight = true;
    try {
      await load();
    } catch {
      // the caller shows its own error state; polling just keeps going
    } finally {
      inFlight = false;
    }
    schedule();
  };

  return {
    start() {
      if (running) return;
      running = true;
      off = visibility.onChange(() => {
        clear();
        if (visibility.isVisible()) void tick();
      });
      if (visibility.isVisible()) void tick();
    },
    /** Load now (after a mutation) and restart the wait. */
    refreshNow() {
      if (!running) return;
      clear();
      void tick();
    },
    stop() {
      running = false;
      clear();
      off?.();
      off = null;
    },
  };
}
