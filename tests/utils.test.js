import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DITHER_METHOD } from '../src/lib/state/settings.svelte.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// haptics.js
// ---------------------------------------------------------------------------

describe('haptics.js', () => {
  let originalVibrate;

  beforeEach(() => {
    vi.resetModules();
    originalVibrate = navigator.vibrate;
  });

  afterEach(() => {
    if (originalVibrate === undefined) {
      delete navigator.vibrate;
    } else {
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        writable: true,
        value: originalVibrate,
      });
    }
  });

  it('returns false when navigator.vibrate is missing or throws', async () => {
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    const { triggerHapticPulse } = await import('../src/lib/utils/haptics.js');
    expect(triggerHapticPulse()).toBe(false);

    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vi.fn(() => {
        throw new Error('blocked');
      }),
    });
    expect(triggerHapticPulse()).toBe(false);
  });

  it('triggers default and array patterns cleanly', async () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrate,
    });

    const {
      triggerHapticPulse,
      HAPTIC_TAP,
      HAPTIC_RESET,
      HAPTIC_SNAP,
    } = await import('../src/lib/utils/haptics.js');

    expect(triggerHapticPulse()).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith(HAPTIC_TAP);

    expect(triggerHapticPulse(HAPTIC_RESET)).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith(HAPTIC_RESET);

    expect(triggerHapticPulse(HAPTIC_SNAP)).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith(HAPTIC_SNAP);
  });

  it('throttles using minGapMs including at t = 0 and does not update lastPulseTs when vibrate returns false', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrate,
    });

    const { triggerHapticPulse } = await import('../src/lib/utils/haptics.js');

    // First pulse at t = 0 with positive minGapMs must succeed (lastPulseTs starts at -Infinity)
    expect(triggerHapticPulse(25, 50)).toBe(true);
    expect(vibrate).toHaveBeenCalledTimes(1);

    // Within gap -> throttled
    now = 30;
    expect(triggerHapticPulse(25, 50)).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(1);

    // Exactly at gap boundary -> allowed, but suppose vibrate returns false
    now = 50;
    vibrate.mockReturnValueOnce(false);
    expect(triggerHapticPulse(25, 50)).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(2);

    // Immediately after a false return (t = 55, only 5ms later) -> MUST NOT be throttled!
    now = 55;
    vibrate.mockReturnValueOnce(true);
    expect(triggerHapticPulse(25, 50)).toBe(true);
    expect(vibrate).toHaveBeenCalledTimes(3);

    // Now lastPulseTs = 55, so t = 90 is throttled for minGapMs = 50
    now = 90;
    expect(triggerHapticPulse(25, 50)).toBe(false);
    // minGapMs = 0 bypasses throttling
    expect(triggerHapticPulse(25, 0)).toBe(true);
    expect(vibrate).toHaveBeenCalledTimes(4);
  });
});

// ---------------------------------------------------------------------------
// snapSound.js
// ---------------------------------------------------------------------------

describe('snapSound.js', () => {
  let originalAudioContext;
  let originalWebkitAudioContext;
  let originalAudio;
  let originalFetch;
  let createdContexts;
  let createdAudioElements;

  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.destination = { kind: 'destination' };
      this.resume = vi.fn(() => {
        this.state = 'running';
        return Promise.resolve();
      });
      this.decodeAudioData = vi.fn(async (buf) => ({ decodedFrom: buf }));
      this.sources = [];
      this.gains = [];
      this.createBufferSource = vi.fn(() => {
        const src = {
          buffer: null,
          connect: vi.fn(),
          start: vi.fn(),
        };
        this.sources.push(src);
        return src;
      });
      this.createGain = vi.fn(() => {
        const gain = {
          gain: { value: 1 },
          connect: vi.fn(),
        };
        this.gains.push(gain);
        return gain;
      });
      createdContexts.push(this);
    }
  }

  class MockAudioElement {
    constructor(src) {
      this.src = src;
      this.volume = 1;
      this.play = vi.fn(() => Promise.resolve());
      createdAudioElements.push(this);
    }
  }

  beforeEach(() => {
    vi.resetModules();
    createdContexts = [];
    createdAudioElements = [];

    originalAudioContext = window.AudioContext;
    originalWebkitAudioContext = window.webkitAudioContext;
    originalAudio = globalThis.Audio;
    originalFetch = globalThis.fetch;

    window.AudioContext = MockAudioContext;
    delete window.webkitAudioContext;
    globalThis.Audio = MockAudioElement;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(16),
    }));
  });

  afterEach(() => {
    window.AudioContext = originalAudioContext;
    window.webkitAudioContext = originalWebkitAudioContext;
    globalThis.Audio = originalAudio;
    globalThis.fetch = originalFetch;
  });

  it('deduplicates concurrent preloadSnapSound() calls and does not re-fetch once decoded', async () => {
    const fetchDef = deferred();
    globalThis.fetch = vi.fn(() => fetchDef.promise);

    const { preloadSnapSound } = await import('../src/lib/utils/snapSound.js');
    preloadSnapSound();
    preloadSnapSound();
    preloadSnapSound();

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);

    fetchDef.resolve({
      ok: true,
      status: 200,
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    await vi.waitFor(() => expect(createdContexts[0].decodeAudioData).toHaveBeenCalledTimes(1));
    await Promise.resolve();

    // Already decoded -> subsequent preload is a no-op
    preloadSnapSound();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('retries preload cleanly after a res.ok === false HTTP failure', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => new ArrayBuffer(12),
      });

    const { preloadSnapSound, playSnapSound } = await import('../src/lib/utils/snapSound.js');

    preloadSnapSound();
    // Wait for failed promise chain to clear loadingPromise
    await new Promise((r) => setTimeout(r, 0));
    expect(createdContexts[0].decodeAudioData).not.toHaveBeenCalled();

    // Retry succeeds
    preloadSnapSound();
    await vi.waitFor(() => expect(createdContexts[0].decodeAudioData).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));

    playSnapSound(0.75);
    expect(createdContexts[0].createBufferSource).toHaveBeenCalledTimes(1);
    expect(createdContexts[0].gains[0].gain.value).toBe(0.75);
    expect(createdAudioElements).toHaveLength(0);
  });

  it('recovers from a closed AudioContext by creating a fresh context and reloading', async () => {
    const { preloadSnapSound, playSnapSound } = await import('../src/lib/utils/snapSound.js');

    preloadSnapSound();
    await vi.waitFor(() => expect(createdContexts[0].decodeAudioData).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));

    // Close first context
    createdContexts[0].state = 'closed';

    // playSnapSound detects closed context -> creates ctx2, triggers preload, falls back to HTMLAudioElement immediately
    playSnapSound(0.5);
    expect(createdContexts).toHaveLength(2);
    expect(createdAudioElements).toHaveLength(1);
    expect(createdAudioElements[0].volume).toBe(0.5);

    await vi.waitFor(() => expect(createdContexts[1].decodeAudioData).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));

    // Next play uses the newly decoded Web Audio buffer on ctx2
    playSnapSound(0.4);
    expect(createdContexts[1].createBufferSource).toHaveBeenCalledTimes(1);
    expect(createdContexts[1].sources[0].start).toHaveBeenCalledWith(0);
    expect(createdContexts[1].gains[0].gain.value).toBe(0.4);
  });

  it('resumes suspended AudioContext in both preloadSnapSound and playSnapSound', async () => {
    const { preloadSnapSound, playSnapSound } = await import('../src/lib/utils/snapSound.js');

    window.AudioContext = class SuspendedCtx extends MockAudioContext {
      constructor() {
        super();
        this.state = 'suspended';
        this.resume = vi.fn(() => Promise.reject(new Error('not allowed yet')));
      }
    };

    preloadSnapSound();
    expect(createdContexts[0].resume).toHaveBeenCalledTimes(1);

    await vi.waitFor(() => expect(createdContexts[0].decodeAudioData).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));

    // Still suspended when playing -> resume() attempted again and Web Audio still plays
    playSnapSound(0.6);
    expect(createdContexts[0].resume).toHaveBeenCalledTimes(2);
    expect(createdContexts[0].sources[0].start).toHaveBeenCalledWith(0);
  });

  it('clamps volume properly in both Web Audio and HTMLAudioElement fallback paths', async () => {
    const { preloadSnapSound, playSnapSound } = await import('../src/lib/utils/snapSound.js');

    // Fallback path when AudioContext is unavailable
    delete window.AudioContext;
    playSnapSound(2.5);
    playSnapSound(-0.3);
    playSnapSound(NaN);
    playSnapSound(0);
    playSnapSound();

    expect(createdAudioElements.map((a) => a.volume)).toEqual([1, 0, 0.6, 0, 0.6]);
    for (const a of createdAudioElements) {
      expect(a.play).toHaveBeenCalledTimes(1);
    }

    // Web Audio path clamping
    vi.resetModules();
    window.AudioContext = MockAudioContext;
    const mod2 = await import('../src/lib/utils/snapSound.js');
    mod2.preloadSnapSound();
    await vi.waitFor(() => expect(createdContexts.at(-1).decodeAudioData).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));

    mod2.playSnapSound(99);
    mod2.playSnapSound(-5);
    mod2.playSnapSound(Infinity);
    mod2.playSnapSound(0);

    const gains = createdContexts.at(-1).gains.map((g) => g.gain.value);
    expect(gains).toEqual([1, 0, 0.6, 0]);
  });
});

// ---------------------------------------------------------------------------
// ditherGradientPreview.js
// ---------------------------------------------------------------------------

describe('ditherGradientPreview.js', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns empty string without caching when 2D context is null or during SSR', async () => {
    // 1. Null 2D context -> returns '', does NOT cache failure
    const ctxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValueOnce(null);

    const { getDitherPreview } = await import('../src/lib/utils/ditherGradientPreview.js');
    expect(getDitherPreview(DITHER_METHOD.FLOYD_STEINBERG)).toBe('');

    // Now provide a working 2D context & toDataURL -> retry must succeed
    ctxSpy.mockImplementation(() => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: vi.fn(),
    }));
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,ok');

    expect(getDitherPreview(DITHER_METHOD.FLOYD_STEINBERG)).toBe('data:image/png;base64,ok');

    // 2. SSR (document === undefined) -> returns '', does NOT cache failure
    vi.stubGlobal('document', undefined);
    expect(getDitherPreview(DITHER_METHOD.ATKINSON)).toBe('');

    vi.unstubAllGlobals();
    expect(getDitherPreview(DITHER_METHOD.ATKINSON)).toBe('data:image/png;base64,ok');
  });

  it('returns cached data URL on repeat calls without re-rendering canvas', async () => {
    const putImageData = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData,
    }));
    const toDataURL = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/png;base64,bayer');

    const { getDitherPreview } = await import('../src/lib/utils/ditherGradientPreview.js');

    const first = getDitherPreview(DITHER_METHOD.ORDERED_BAYER);
    const second = getDitherPreview(DITHER_METHOD.ORDERED_BAYER);

    expect(first).toBe('data:image/png;base64,bayer');
    expect(second).toBe(first);
    expect(putImageData).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledWith('image/png');
  });

  it('produces valid, pairwise-distinct 1-bit pixel outputs for all 9 active dither methods', async () => {
    const capturedBuffers = new Map();
    let currentMethod = null;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (imgData) => {
        capturedBuffers.set(currentMethod, {
          width: imgData.width,
          height: imgData.height,
          data: new Uint8ClampedArray(imgData.data),
        });
      },
    }));
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(
      () => `data:image/png;base64,${currentMethod}`
    );

    const { getDitherPreview } = await import('../src/lib/utils/ditherGradientPreview.js');

    const ALL_9_METHODS = [
      DITHER_METHOD.ONLY_PALETTE,
      DITHER_METHOD.FLOYD_STEINBERG,
      DITHER_METHOD.ORDERED_BAYER,
      DITHER_METHOD.ATKINSON,
      DITHER_METHOD.JJN,
      DITHER_METHOD.STUCKI,
      DITHER_METHOD.BURKES,
      DITHER_METHOD.SIERRA,
      DITHER_METHOD.RANDOM,
    ];

    const fingerprints = new Set();

    for (const method of ALL_9_METHODS) {
      currentMethod = method;
      const url = getDitherPreview(method);
      expect(url).toBe(`data:image/png;base64,${method}`);

      const buf = capturedBuffers.get(method);
      expect(buf).toBeDefined();
      expect(buf.width).toBe(64);
      expect(buf.height).toBe(64);
      expect(buf.data.length).toBe(64 * 64 * 4);

      let leftSum = 0;
      let rightSum = 0;
      const lumaBits = [];

      for (let y = 0; y < 64; y++) {
        for (let x = 0; x < 64; x++) {
          const p = (y * 64 + x) * 4;
          const r = buf.data[p];
          const g = buf.data[p + 1];
          const b = buf.data[p + 2];
          const a = buf.data[p + 3];

          // Strict 1-bit monochrome opaque invariant
          expect(r === 0 || r === 255).toBe(true);
          expect(g).toBe(r);
          expect(b).toBe(r);
          expect(a).toBe(255);

          if (x < 32) leftSum += r;
          else rightSum += r;

          lumaBits.push(r === 255 ? '1' : '0');
        }
      }

      // Gradient goes dark on left -> bright on right
      expect(rightSum).toBeGreaterThan(leftSum);
      fingerprints.add(lumaBits.join(''));
    }

    // Every one of the 9 methods must generate a distinct 1-bit dither pattern
    expect(fingerprints.size).toBe(9);
  });
});
