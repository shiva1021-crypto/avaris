export type DevicePerformanceTier = 'low' | 'balanced' | 'high';

export interface DevicePerformanceProfile {
  tier: DevicePerformanceTier;
  dprCap: number;
  portalSize: number;
  shadows: boolean;
  eagerOptionalRooms: boolean;
  backgroundWarmDelayMs: number;
}

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: {
    effectiveType?: string;
    saveData?: boolean;
  };
};

let cachedProfile: DevicePerformanceProfile | null = null;

export function getDevicePerformanceProfile(): DevicePerformanceProfile {
  if (cachedProfile) return cachedProfile;

  const nav = navigator as NavigatorWithHints;
  const memory = nav.deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency || 4;
  const connection = nav.connection;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const narrow = matchMedia('(max-width: 767px)').matches;
  const constrainedNetwork = Boolean(
    connection?.saveData ||
    connection?.effectiveType === 'slow-2g' ||
    connection?.effectiveType === '2g' ||
    connection?.effectiveType === '3g',
  );
  const low = constrainedNetwork || memory <= 4 || cores <= 4;
  const high = !low && !coarse && !narrow && memory >= 8 && cores >= 8;
  const tier: DevicePerformanceTier = low ? 'low' : high ? 'high' : 'balanced';

  cachedProfile = tier === 'low'
    ? {
        tier,
        dprCap: 1,
        portalSize: 256,
        shadows: false,
        eagerOptionalRooms: false,
        backgroundWarmDelayMs: 5000,
      }
    : tier === 'high'
      ? {
          tier,
          dprCap: 1.5,
          portalSize: 512,
          shadows: true,
          eagerOptionalRooms: true,
          backgroundWarmDelayMs: 1800,
        }
      : {
          tier,
          dprCap: 1.25,
          portalSize: 384,
          shadows: !coarse,
          eagerOptionalRooms: true,
          backgroundWarmDelayMs: 2800,
        };

  return cachedProfile;
}

export function scheduleIdleWork(callback: () => void, delayMs: number): () => void {
  let cancelled = false;
  let idleId: number | undefined;
  const timer = window.setTimeout(() => {
    if (cancelled) return;
    if ('requestIdleCallback' in window) {
      idleId = window.requestIdleCallback(
        () => {
          if (!cancelled) callback();
        },
        { timeout: 1800 },
      );
    } else {
      callback();
    }
  }, delayMs);

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
    if (idleId !== undefined && 'cancelIdleCallback' in window) {
      window.cancelIdleCallback(idleId);
    }
  };
}
