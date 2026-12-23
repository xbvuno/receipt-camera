/**
 * Native haptic vibration feedback helper.
 * Invoked synchronously inside pointer/touch handlers to preserve user activation.
 */

let lastPulseTs = -Infinity;

export const HAPTIC_TAP = 35;
export const HAPTIC_TICK = 25;
export const HAPTIC_RESET = [45, 30, 45];
export const HAPTIC_SNAP = [60, 30, 60];

export function triggerHapticPulse(pattern = HAPTIC_TAP, minGapMs = 0) {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return false;
    }

    const now = performance.now();
    if (minGapMs > 0 && now - lastPulseTs < minGapMs) {
      return false;
    }

    const ok = Boolean(navigator.vibrate(pattern));
    if (ok) {
      lastPulseTs = now;
    }
    return ok;
  } catch {
    return false;
  }
}
