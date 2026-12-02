export type DevicePerformanceTier = 'lite' | 'low' | 'balanced' | 'ultra';

export interface DevicePerformanceProfile {
  tier: DevicePerformanceTier;
  dprCap: number;
  maxPixels: number;
  portalSize: number;
  portalHz: number;
  reflectionScale: number;
  reflectionInterval: number;
  bloomScale: number;
  opticalQuality: number;
  radialSamples: number;
  eagerOptionalRooms: boolean;
  backgroundWarmDelayMs: number;
}

const profiles: readonly DevicePerformanceProfile[] = [
  { tier: 'lite', dprCap: 1, maxPixels: 2_750_000, portalSize: 192, portalHz: 15,
    reflectionScale: 0.55, reflectionInterval: 5, bloomScale: 0.75,
    opticalQuality: 0.5, radialSamples: 4, eagerOptionalRooms: false, backgroundWarmDelayMs: 6000 },
  { tier: 'low', dprCap: 1.15, maxPixels: 3_200_000, portalSize: 256, portalHz: 20,
    reflectionScale: 0.72, reflectionInterval: 3, bloomScale: 0.85,
    opticalQuality: 0.5, radialSamples: 6, eagerOptionalRooms: false, backgroundWarmDelayMs: 5000 },
  { tier: 'balanced', dprCap: 1.5, maxPixels: 4_000_000, portalSize: 384, portalHz: 30,
    reflectionScale: 0.85, reflectionInterval: 2, bloomScale: 1,
    opticalQuality: 1, radialSamples: 8, eagerOptionalRooms: true, backgroundWarmDelayMs: 2800 },
  { tier: 'ultra', dprCap: 1.5, maxPixels: 4_500_000, portalSize: 512, portalHz: 30,
    reflectionScale: 1, reflectionInterval: 1, bloomScale: 1,
    opticalQuality: 1, radialSamples: 12, eagerOptionalRooms: true, backgroundWarmDelayMs: 1800 },
];

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: { effectiveType?: string; saveData?: boolean };
};

export function createGraphicsQuality() {
  const nav = navigator as NavigatorWithHints;
  const constrained = (nav.deviceMemory !== undefined && nav.deviceMemory <= 4) ||
    navigator.hardwareConcurrency <= 4;
  const conserveData = nav.connection?.saveData ||
    ['slow-2g', '2g', '3g'].includes(nav.connection?.effectiveType ?? '');
  let index = constrained ? 1 : 2;
  let lastChange = performance.now();
  let samples = 0;
  let slow = 0;
  let fast = 0;
  let healthyWindows = 0;
  let slowWindows = 0;
  let observedAt = lastChange;

  function reset() {
    samples = slow = fast = healthyWindows = slowWindows = 0;
    observedAt = performance.now();
  }

  return {
    get profile() { return profiles[index]; },
    get conserveData() { return Boolean(conserveData); },
    reset,
    sample(interval: number, cpu: number, gpu: number | null, now: number) {
      if (interval <= 0) return false;
      const budget = index <= 1 ? 36 : 23;
      samples++;
      if (Math.max(interval, cpu, gpu ?? 0) > budget) slow++;
      if (interval < 19 && cpu < 12 && (gpu === null || gpu < 12)) fast++;
      if (samples < 24 || now - observedAt < 1100) return false;
      slowWindows = slow / samples >= 0.45 ? slowWindows + 1 : 0;
      const drop = slowWindows >= 2 && now - lastChange >= 2800;
      healthyWindows = fast / samples >= 0.9 ? healthyWindows + 1 : 0;
      const raise = healthyWindows >= 7 && now - lastChange >= 7000;
      samples = slow = fast = 0;
      observedAt = now;
      const next = Math.max(0, Math.min(profiles.length - 1, index + (drop ? -1 : raise ? 1 : 0)));
      if (next === index) return false;
      index = next;
      lastChange = now;
      reset();
      return true;
    },
  };
}

let lastInteraction = -Infinity;
const recordInteraction = () => { lastInteraction = performance.now(); };
for (const event of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart']) {
  window.addEventListener(event, recordInteraction, { passive: true, capture: true });
}

export function scheduleIdleWork(
  callback: () => void,
  delayMs: number,
  canRun: () => boolean = () => true,
  minimumBudgetMs = 2,
  timeoutMs?: number,
): () => void {
  let cancelled = false;
  let timer = 0;
  let idleId = 0;
  const schedule = (delay: number) => {
    timer = window.setTimeout(() => {
      if (cancelled) return;
      const run = (deadline?: IdleDeadline) => {
        if (cancelled) return;
        if (document.hidden || (minimumBudgetMs > 0 && performance.now() - lastInteraction < 450) ||
            !canRun() || (deadline && !deadline.didTimeout && deadline.timeRemaining() < minimumBudgetMs)) {
          schedule(160);
          return;
        }
        callback();
      };
      if (typeof window.requestIdleCallback === 'function') {
        const timeout = timeoutMs ?? (minimumBudgetMs === 0 ? 240 : undefined);
        idleId = window.requestIdleCallback(run, timeout === undefined ? undefined : { timeout });
      }
      else run();
    }, delay);
  };
  schedule(delayMs);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
    if (idleId && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
  };
}

export function waitForIdle(signal: AbortSignal, canRun: () => boolean, timeoutMs?: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const cancel = scheduleIdleWork(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, 0, canRun, 2, timeoutMs);
    function onAbort() {
      cancel();
      reject(signal.reason);
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
