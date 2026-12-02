export function perfMark(name: string, detail?: Record<string, boolean | number | string>): void {
  if (typeof performance === 'undefined' || typeof performance.mark !== 'function') return;
  try {
    if (detail) performance.mark(name, { detail });
    else performance.mark(name);
  } catch {
    // Ignore performance API restrictions.
  }
}

export function perfMeasure(name: string, startMark: string, endMark?: string): number | null {
  if (typeof performance === 'undefined' || typeof performance.measure !== 'function') return null;
  try {
    const entry = endMark
      ? performance.measure(name, startMark, endMark)
      : performance.measure(name, startMark);
    return entry?.duration ?? null;
  } catch {
    return null;
  }
}

export function collectPerfTimeline(): Record<string, { startMs: number; durationMs: number }> {
  if (typeof performance === 'undefined') return {};
  const result: Record<string, { startMs: number; durationMs: number }> = {};
  const entries = performance.getEntriesByType('measure');
  for (const entry of entries) {
    if (entry.name.startsWith('mybi:')) {
      result[entry.name] = {
        startMs: Number(entry.startTime.toFixed(2)),
        durationMs: Number(entry.duration.toFixed(2)),
      };
    }
  }
  return result;
}
