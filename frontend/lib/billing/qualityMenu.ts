/*
| Quality choice (doc 5, 6.5). Pure. The menu exists only when a title has two or more renditions.
| Qualities above the plan cap are listed but locked, with the name of the plan that unlocks them.
*/
export const QUALITY_STORAGE_KEY = "billing.playerQuality.v1";
const LABEL: Record<number, string> = { 480: "480p", 720: "720p HD", 1080: "1080p Full HD" };
export const qualityText = (q: number) => LABEL[q] ?? `${q}p`;

export type QualityOption = { value: number | null; label: string; selected: boolean; locked: boolean; hint: string | null };
export type QualityMenuModel = { options: QualityOption[]; announce: string };

type PlanLike = { name: string; maxQuality: number | null; pricePaise: number };

/** The cheapest plan whose cap allows `quality`. */
export const planUnlocking = (quality: number, plans: PlanLike[]): string | null => {
  const hit = plans.filter((p) => (p.maxQuality ?? 0) >= quality).sort((a, b) => a.pricePaise - b.pricePaise)[0];
  return hit?.name ?? null;
};

export function getQualityMenu({ available, maxQuality, selected, plans = [] }: { available: number[]; maxQuality: number | null; selected: number | null; plans?: PlanLike[] }): QualityMenuModel | null {
  const list = [...new Set(available)].sort((a, b) => a - b);
  if (list.length < 2) return null; // one rendition (or none): no menu at all
  const cap = maxQuality ?? Infinity;
  const options: QualityOption[] = [{ value: null, label: "Auto", selected: selected === null, locked: false, hint: null }];
  for (const q of list) {
    const locked = q > cap;
    options.push({ value: q, label: qualityText(q), selected: selected === q, locked, hint: locked ? planUnlocking(q, plans) : null });
  }
  const current = options.find((o) => o.selected) ?? options[0];
  return { options, announce: `Quality: ${current.label}` };
}

// ---- remembered per device, never fatal ----
type StorageLike = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void };

export function loadStoredQuality(storage: StorageLike | null | undefined): number | null {
  try {
    const raw = storage?.getItem(QUALITY_STORAGE_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
export function saveStoredQuality(storage: StorageLike | null | undefined, quality: number | null) {
  try {
    if (quality === null) storage?.removeItem(QUALITY_STORAGE_KEY);
    else storage?.setItem(QUALITY_STORAGE_KEY, String(quality));
  } catch {
    /* storage blocked: the choice still works for this session */
  }
}

// ---- minting with a quality ----
/*
| Asks for `quality`; if the server says QUALITY_NOT_ALLOWED, asks again with no quality (the best the plan allows)
| and reports the fallback so the caller can say "Playing at {q}p, the best your plan allows".
*/
export async function mintWithFallback<G extends { quality?: number | null }>(args: {
  mint: (quality: number | undefined) => Promise<G>;
  quality: number | null;
  isQualityRefused: (e: unknown) => boolean;
}): Promise<{ grant: G; fellBack: boolean }> {
  if (args.quality === null) return { grant: await args.mint(undefined), fellBack: false };
  try {
    return { grant: await args.mint(args.quality), fellBack: false };
  } catch (e) {
    if (!args.isQualityRefused(e)) throw e;
    return { grant: await args.mint(undefined), fellBack: true };
  }
}

// ---- switching ----
/*
| Rapid choices become ONE mint (last choice wins), after `debounceMs` of quiet (same idea as the seek debounce).
| A failure keeps the current source (apply is not called) and reports it. Choices during a mint queue the latest one.
*/
export function createQualitySwitcher<G>(deps: {
  mint: (quality: number | null) => Promise<G>;
  apply: (grant: G, quality: number | null) => void;
  onBusy: (busy: boolean) => void;
  onFail: (quality: number | null) => void;
  debounceMs?: number;
}) {
  const debounceMs = deps.debounceMs ?? 400;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { q: number | null } | null = null;
  let running = false;
  let destroyed = false;

  const run = async () => {
    if (running || !pending || destroyed) return;
    const { q } = pending;
    pending = null;
    running = true;
    deps.onBusy(true);
    try {
      const grant = await deps.mint(q);
      if (!destroyed) deps.apply(grant, q);
    } catch {
      if (!destroyed) deps.onFail(q);
    } finally {
      running = false;
      if (pending && !destroyed) void run();
      else deps.onBusy(false);
    }
  };

  return {
    choose(q: number | null) {
      pending = { q };
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, debounceMs);
    },
    destroy() {
      destroyed = true;
      if (timer) clearTimeout(timer);
    },
  };
}

// ---- recovery limit ----
/* At most `max` automatic recoveries inside `windowMs`; after that the caller shows "Playback problem". */
export function createRecoveryLimiter({ max = 2, windowMs = 60_000, now = Date.now }: { max?: number; windowMs?: number; now?: () => number } = {}) {
  let stamps: number[] = [];
  return {
    /** True (and counted) if another automatic recovery is allowed. */
    allow() {
      const t = now();
      stamps = stamps.filter((s) => t - s < windowMs);
      if (stamps.length >= max) return false;
      stamps.push(t);
      return true;
    },
    reset() {
      stamps = [];
    },
  };
}
