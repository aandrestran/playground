import { useEffect, useState } from 'react';

/**
 * Triggers a low-frequency re-render while `enabled` is true so memoized UI
 * displaying wall-clock relative ages stays current between feed refreshes.
 */
export function useWallClockTick(enabled: boolean, intervalMs = 30_000): number {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || !Number.isFinite(intervalMs) || intervalMs <= 0) return;
    const id = globalThis.setInterval(() => {
      setTick((n) => n + 1);
    }, intervalMs);
    return () => {
      globalThis.clearInterval(id);
    };
  }, [enabled, intervalMs]);

  return Date.now();
}
