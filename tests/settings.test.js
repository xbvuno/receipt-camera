import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ASPECT_RATIOS,
  WIDTH_MIN,
  WIDTH_MAX,
  DEFAULT_WIDTH,
  SCALE_CONFIG,
  ADJUSTMENT_CONTROLS,
  DITHER_METHOD,
  DITHER_CONTROLS,
  snap,
  computeResizePlan,
  sanitizeResize,
} from '../src/lib/state/settings.svelte.js';

async function loadFreshSettings() {
  vi.resetModules();
  return import('../src/lib/state/settings.svelte.js');
}

describe('settings constants & pure helpers', () => {
  describe('exported constants', () => {
    it('defines expected aspect ratios, width bounds, scale, adjustment, and dither configs', () => {
      expect(ASPECT_RATIOS).toEqual([
        { id: 'original', label: 'ORIGINAL', value: null },
        { id: '1:1', label: '1:1', value: 1 },
        { id: '16:9', label: '16:9', value: 9 / 16 },
        { id: '4:3', label: '4:3', value: 3 / 4 },
        { id: '3:2', label: '3:2', value: 2 / 3 },
      ]);

      expect(WIDTH_MIN).toBe(16);
      expect(WIDTH_MAX).toBe(2048);
      expect(DEFAULT_WIDTH).toBe(384);
      expect(SCALE_CONFIG).toEqual({ min: 1, max: 5, step: 1, default: 1 });
      expect(Object.values(DITHER_METHOD)).toHaveLength(9);
      expect(DITHER_CONTROLS.amount.default).toBe(0.66);
      expect(DITHER_CONTROLS.matrixScale.default).toBe(1);
      expect(DITHER_CONTROLS.seed.default).toBe(1.0);
    });
  });

  describe('snap()', () => {
    it('returns cfg.default for non-finite or non-numeric inputs', () => {
      for (const bad of [NaN, Infinity, -Infinity, '', '   ', 'abc', null, undefined, {}]) {
        expect(snap(bad, ADJUSTMENT_CONTROLS.gamma)).toBe(1.0);
        expect(snap(bad, ADJUSTMENT_CONTROLS.blacks)).toBe(0.0);
        expect(snap(bad, DITHER_CONTROLS.amount)).toBe(0.66);
      }
    });

    it('snaps positive-range controls relative to min and clamps within [min, max]', () => {
      const gamma = ADJUSTMENT_CONTROLS.gamma; // min 0.3, max 3.0, step 0.02
      expect(snap(0.1, gamma)).toBe(0.3);
      expect(snap(5.0, gamma)).toBe(3.0);
      expect(snap(1.011, gamma)).toBe(1.02);
      expect(snap('1.33', gamma)).toBe(1.34);

      const amount = DITHER_CONTROLS.amount; // min 0, max 1, step 0.02
      expect(snap(-0.5, amount)).toBe(0);
      expect(snap(1.5, amount)).toBe(1);
      expect(snap(0.651, amount)).toBe(0.66);
    });

    it('snaps bipolar controls around 0 and normalizes -0 to +0', () => {
      const blacks = ADJUSTMENT_CONTROLS.blacks; // min -0.5, max 0.5, step 0.02
      expect(snap(-0.9, blacks)).toBe(-0.5);
      expect(snap(0.9, blacks)).toBe(0.5);
      expect(snap(' -0.23 ', blacks)).toBe(-0.22);
      expect(snap(0.031, blacks)).toBe(0.04);

      const zero = snap(-0.005, blacks);
      expect(Object.is(zero, 0)).toBe(true);
    });

    it('snaps integer contrast control cleanly', () => {
      const contrast = ADJUSTMENT_CONTROLS.contrast; // min -100, max 500, step 1
      expect(snap(-200, contrast)).toBe(-100);
      expect(snap(999, contrast)).toBe(500);
      expect(snap(42.6, contrast)).toBe(43);
      expect(Object.is(snap(-0.2, contrast), 0)).toBe(true);
    });
  });

  describe('computeResizePlan()', () => {
    it('keeps full frame without cropping for original or unknown ratio', () => {
      const plan = computeResizePlan(1200, 800, 'original', 384, 1);
      expect(plan).toEqual({
        crop: { sx: 0, sy: 0, sw: 1200, sh: 800 },
        baseWidth: 384,
        baseHeight: 256,
        pixelScale: 1,
        ditherWidth: 384,
        ditherHeight: 256,
        outWidth: 384,
        outHeight: 256,
      });

      const unknown = computeResizePlan(1200, 800, 'unknown-ratio', 384, 1);
      expect(unknown).toEqual(plan);
    });

    it('center-crops horizontally when source is wider than desired portrait ratio', () => {
      // 1600x900 (ratio 1.777) -> portrait 4:3 (desiredRatio = 0.75)
      // sw = round(900 * 0.75) = 675, sx = floor((1600 - 675) / 2) = 462
      const plan = computeResizePlan(1600, 900, '4:3', 384, 1);
      expect(plan.crop).toEqual({ sx: 462, sy: 0, sw: 675, sh: 900 });
      expect(plan.baseWidth).toBe(384);
      expect(plan.baseHeight).toBe(512);
      expect(plan.outWidth).toBe(384);
      expect(plan.outHeight).toBe(512);
      expect(plan.ditherWidth).toBe(384);
      expect(plan.ditherHeight).toBe(512);
    });

    it('center-crops vertically when source is taller than desired ratio', () => {
      // 600x1200 (ratio 0.5) -> 1:1 (desiredRatio = 1)
      // sh = round(600 / 1) = 600, sy = floor((1200 - 600) / 2) = 300
      const plan = computeResizePlan(600, 1200, '1:1', 384, 1);
      expect(plan.crop).toEqual({ sx: 0, sy: 300, sw: 600, sh: 600 });
      expect(plan.outWidth).toBe(384);
      expect(plan.outHeight).toBe(384);
    });

    it('does not crop when source ratio already matches desired ratio', () => {
      const plan = computeResizePlan(600, 800, '4:3', 384, 1);
      expect(plan.crop).toEqual({ sx: 0, sy: 0, sw: 600, sh: 800 });
    });

    it('subtracts remainders so outWidth and outHeight are strictly divisible by pixelScale', () => {
      // 384 % 5 = 4 -> outWidth = 380, ditherWidth = 76
      // 512 % 5 = 2 -> outHeight = 510, ditherHeight = 102
      const plan = computeResizePlan(600, 800, '4:3', 384, 5);
      expect(plan.pixelScale).toBe(5);
      expect(plan.baseWidth).toBe(384);
      expect(plan.baseHeight).toBe(512);
      expect(plan.outWidth).toBe(380);
      expect(plan.outHeight).toBe(510);
      expect(plan.outWidth % plan.pixelScale).toBe(0);
      expect(plan.outHeight % plan.pixelScale).toBe(0);
      expect(plan.ditherWidth).toBe(76);
      expect(plan.ditherHeight).toBe(102);
    });

    it('clamps invalid source sizes, targetWidth, and pixelScale safely', () => {
      const plan = computeResizePlan(0, -100, 'original', 'bad', 'bad');
      expect(plan.crop).toEqual({ sx: 0, sy: 0, sw: 1, sh: 1 });
      expect(plan.baseWidth).toBe(DEFAULT_WIDTH);
      expect(plan.pixelScale).toBe(SCALE_CONFIG.default);

      const minPlan = computeResizePlan(100, 100, '1:1', 1, 0);
      expect(minPlan.baseWidth).toBe(WIDTH_MIN);
      expect(minPlan.pixelScale).toBe(SCALE_CONFIG.min);

      const maxPlan = computeResizePlan(100, 100, '1:1', 99999, 99);
      expect(maxPlan.baseWidth).toBe(WIDTH_MAX);
      expect(maxPlan.pixelScale).toBe(SCALE_CONFIG.max);
      expect(maxPlan.outWidth).toBe(2045);
      expect(maxPlan.ditherWidth).toBe(409);

      // Extremely wide source with small targetWidth guarantees outHeight >= pixelScale
      const ultraWide = computeResizePlan(10000, 1, 'original', 16, 5);
      expect(ultraWide.outHeight).toBe(5);
      expect(ultraWide.ditherHeight).toBe(1);
    });
  });

  describe('sanitizeResize()', () => {
    it('returns defaults for null, undefined, or non-object inputs', () => {
      expect(sanitizeResize(null)).toEqual({ ratio: '4:3', width: 384, scale: 1 });
      expect(sanitizeResize(undefined)).toEqual({ ratio: '4:3', width: 384, scale: 1 });
      expect(sanitizeResize('bad')).toEqual({ ratio: '4:3', width: 384, scale: 1 });
    });

    it('maps legacy portrait ratio labels to canonical ids', () => {
      expect(sanitizeResize({ ratio: '9:16' }).ratio).toBe('16:9');
      expect(sanitizeResize({ ratio: '3:4' }).ratio).toBe('4:3');
      expect(sanitizeResize({ ratio: '2:3' }).ratio).toBe('3:2');
    });

    it('falls back to default for invalid ratio, clamps width, and requires integer scale in [1, 5]', () => {
      expect(
        sanitizeResize({ ratio: '21:9', width: '4096', scale: 2.5 })
      ).toEqual({ ratio: '4:3', width: 2048, scale: 1 });

      expect(
        sanitizeResize({ ratio: '1:1', width: 4.2, scale: 0 })
      ).toEqual({ ratio: '1:1', width: 16, scale: 1 });

      expect(
        sanitizeResize({ ratio: 'original', width: 511.6, scale: 4 })
      ).toEqual({ ratio: 'original', width: 512, scale: 4 });

      expect(
        sanitizeResize({ ratio: '3:2', width: NaN, scale: 6 })
      ).toEqual({ ratio: '3:2', width: 384, scale: 1 });
    });
  });
});

describe('ResizeState store hydration, migration, and persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('hydrates with defaults when localStorage is empty', async () => {
    const { resizeState } = await loadFreshSettings();

    expect(resizeState.ratio).toBe('4:3');
    expect(resizeState.width).toBe(384);
    expect(resizeState.scale).toBe(1);
    expect(resizeState.isModified).toBe(false);
    expect(resizeState.isKeyModified('ratio')).toBe(false);
    expect(resizeState.isKeyModified('width')).toBe(false);
    expect(resizeState.isKeyModified('scale')).toBe(false);
    expect(resizeState.isKeyModified('unknown')).toBe(false);
  });

  it('hydrates and sanitizes v3 state from localStorage (preserving explicit original ratio)', async () => {
    window.localStorage.setItem(
      'receipt-cam:resize',
      JSON.stringify({
        state: { ratio: 'original', width: 640, scale: 3 },
        version: 3,
      })
    );

    const { resizeState } = await loadFreshSettings();
    expect(resizeState.ratio).toBe('original');
    expect(resizeState.width).toBe(640);
    expect(resizeState.scale).toBe(3);
    expect(resizeState.isModified).toBe(true);
    expect(resizeState.isKeyModified('ratio')).toBe(true);
    expect(resizeState.isKeyModified('width')).toBe(true);
    expect(resizeState.isKeyModified('scale')).toBe(true);
  });

  it('migrates pre-v3 ratio "original" to default "4:3" while preserving other ratios and legacy ratios', async () => {
    window.localStorage.setItem(
      'receipt-cam:resize',
      JSON.stringify({
        state: { ratio: 'original', width: 500, scale: 2 },
        version: 2,
      })
    );

    let mod = await loadFreshSettings();
    expect(mod.resizeState.ratio).toBe('4:3');
    expect(mod.resizeState.width).toBe(500);
    expect(mod.resizeState.scale).toBe(2);

    // Legacy '9:16' in v1 migrates via sanitizeResize to '16:9'
    window.localStorage.setItem(
      'receipt-cam:resize',
      JSON.stringify({
        state: { ratio: '9:16', width: 400, scale: 4 },
        version: 1,
      })
    );

    mod = await loadFreshSettings();
    expect(mod.resizeState.ratio).toBe('16:9');
    expect(mod.resizeState.width).toBe(400);
    expect(mod.resizeState.scale).toBe(4);
  });

  it('mutates, clamps, ignores invalid values, persists v3, and resets individual keys', async () => {
    const { resizeState } = await loadFreshSettings();

    resizeState.setRatio('invalid');
    resizeState.setWidth('not-a-number');
    resizeState.setScale(Infinity);
    expect(window.localStorage.getItem('receipt-cam:resize')).toBeNull();

    resizeState.setRatio('1:1');
    resizeState.setWidth(9999);
    resizeState.setScale(2.6);

    expect(resizeState.ratio).toBe('1:1');
    expect(resizeState.width).toBe(2048);
    expect(resizeState.scale).toBe(3);
    expect(resizeState.isModified).toBe(true);

    expect(JSON.parse(window.localStorage.getItem('receipt-cam:resize'))).toEqual({
      state: { ratio: '1:1', width: 2048, scale: 3 },
      version: 3,
    });

    resizeState.resetKey('ratio');
    expect(resizeState.ratio).toBe('4:3');
    expect(resizeState.isKeyModified('ratio')).toBe(false);
    expect(resizeState.isModified).toBe(true);

    resizeState.resetKey('width');
    resizeState.resetKey('scale');
    resizeState.resetKey('nonexistent');
    expect(resizeState.width).toBe(384);
    expect(resizeState.scale).toBe(1);
    expect(resizeState.isModified).toBe(false);
    expect(JSON.parse(window.localStorage.getItem('receipt-cam:resize'))).toEqual({
      state: { ratio: '4:3', width: 384, scale: 1 },
      version: 3,
    });
  });
});

describe('AdjustmentsState store hydration and persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('hydrates defaults when storage is empty or version mismatches', async () => {
    let mod = await loadFreshSettings();
    expect(mod.adjustmentsState.gamma).toBe(1.0);
    expect(mod.adjustmentsState.blacks).toBe(0.0);
    expect(mod.adjustmentsState.whites).toBe(0.0);
    expect(mod.adjustmentsState.contrast).toBe(0);
    expect(mod.adjustmentsState.isModified).toBe(false);

    window.localStorage.setItem(
      'receipt-cam:adjustments',
      JSON.stringify({ state: { gamma: 2.0 }, version: 99 })
    );
    mod = await loadFreshSettings();
    expect(mod.adjustmentsState.gamma).toBe(1.0);
    expect(mod.adjustmentsState.isModified).toBe(false);
  });

  it('hydrates v1 state and snaps out-of-range / off-step values', async () => {
    window.localStorage.setItem(
      'receipt-cam:adjustments',
      JSON.stringify({
        state: { gamma: 9.9, blacks: -0.23, whites: 0.75, contrast: 12.7 },
        version: 1,
      })
    );

    const { adjustmentsState } = await loadFreshSettings();
    expect(adjustmentsState.gamma).toBe(3.0);
    expect(adjustmentsState.blacks).toBe(-0.22);
    expect(adjustmentsState.whites).toBe(0.5);
    expect(adjustmentsState.contrast).toBe(13);
    expect(adjustmentsState.isModified).toBe(true);
    expect(adjustmentsState.isKeyModified('gamma')).toBe(true);
    expect(adjustmentsState.isKeyModified('unknown')).toBe(false);
  });

  it('sets, snaps, persists v1, and resets individual adjustment keys', async () => {
    const { adjustmentsState } = await loadFreshSettings();

    adjustmentsState.set('unknown', 5);
    expect(window.localStorage.getItem('receipt-cam:adjustments')).toBeNull();

    adjustmentsState.set('gamma', 1.415);
    adjustmentsState.set('contrast', -50.4);
    expect(adjustmentsState.gamma).toBe(1.42);
    expect(adjustmentsState.contrast).toBe(-50);
    expect(adjustmentsState.isModified).toBe(true);
    expect(adjustmentsState.isKeyModified('gamma')).toBe(true);
    expect(adjustmentsState.isKeyModified('blacks')).toBe(false);

    expect(
      JSON.parse(window.localStorage.getItem('receipt-cam:adjustments'))
    ).toEqual({
      state: { gamma: 1.42, blacks: 0, whites: 0, contrast: -50 },
      version: 1,
    });

    adjustmentsState.resetKey('unknown');
    adjustmentsState.resetKey('gamma');
    adjustmentsState.resetKey('contrast');
    expect(adjustmentsState.gamma).toBe(1.0);
    expect(adjustmentsState.contrast).toBe(0);
    expect(adjustmentsState.isModified).toBe(false);
  });
});

describe('DitherState store hydration, legacy migration, and persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('hydrates defaults when localStorage is empty', async () => {
    const { ditherState } = await loadFreshSettings();

    expect(ditherState.enabled).toBe(true);
    expect(ditherState.method).toBe(DITHER_METHOD.FLOYD_STEINBERG);
    expect(ditherState.amount).toBe(0.66);
    expect(ditherState.matrixScale).toBe(1);
    expect(ditherState.seed).toBe(1.0);
    expect(ditherState.isAmountModified).toBe(false);
    expect(ditherState.isControlsModified).toBe(false);
  });

  it('maps stored enabled:false to enabled:true + ONLY_PALETTE', async () => {
    window.localStorage.setItem(
      'receipt-cam:dither',
      JSON.stringify({
        state: {
          enabled: false,
          method: DITHER_METHOD.ATKINSON,
          amount: 0.9,
          matrixScale: 4,
          seed: 42,
        },
        version: 1,
      })
    );

    const { ditherState } = await loadFreshSettings();
    expect(ditherState.enabled).toBe(true);
    expect(ditherState.method).toBe(DITHER_METHOD.ONLY_PALETTE);
    expect(ditherState.amount).toBe(0.9);
    // matrixScale and seed always reset to defaults on hydration
    expect(ditherState.matrixScale).toBe(1);
    expect(ditherState.seed).toBe(1.0);
    // isAmountModified is false when method === ONLY_PALETTE even if amount !== default
    expect(ditherState.isAmountModified).toBe(false);
    expect(ditherState.isControlsModified).toBe(true);
  });

  it('migrates legacy Sierra methods ("two_row_sierra", "sierra_lite") to "sierra"', async () => {
    for (const legacy of ['two_row_sierra', 'sierra_lite']) {
      window.localStorage.setItem(
        'receipt-cam:dither',
        JSON.stringify({ state: { enabled: true, method: legacy }, version: 1 })
      );
      const { ditherState } = await loadFreshSettings();
      expect(ditherState.method).toBe(DITHER_METHOD.SIERRA);
    }
  });

  it('falls back to FLOYD_STEINBERG for unknown persisted method', async () => {
    window.localStorage.setItem(
      'receipt-cam:dither',
      JSON.stringify({
        state: { enabled: true, method: 'does_not_exist', amount: 1.5 },
        version: 1,
      })
    );

    const { ditherState } = await loadFreshSettings();
    expect(ditherState.method).toBe(DITHER_METHOD.FLOYD_STEINBERG);
    expect(ditherState.amount).toBe(1.0);
    expect(ditherState.isAmountModified).toBe(true);
    expect(ditherState.isControlsModified).toBe(false);
  });

  it('selects valid methods, ignores invalid methods, updates/resets amount, and persists v1', async () => {
    const { ditherState } = await loadFreshSettings();

    ditherState.selectMethod('invalid_algo');
    expect(ditherState.method).toBe(DITHER_METHOD.FLOYD_STEINBERG);
    expect(window.localStorage.getItem('receipt-cam:dither')).toBeNull();

    ditherState.selectMethod(DITHER_METHOD.ORDERED_BAYER);
    ditherState.setAmount(0.41);
    expect(ditherState.method).toBe(DITHER_METHOD.ORDERED_BAYER);
    expect(ditherState.amount).toBe(0.42);
    expect(ditherState.isControlsModified).toBe(true);
    expect(ditherState.isAmountModified).toBe(true);

    expect(JSON.parse(window.localStorage.getItem('receipt-cam:dither'))).toEqual({
      state: {
        enabled: true,
        method: DITHER_METHOD.ORDERED_BAYER,
        amount: 0.42,
        matrixScale: 1,
        seed: 1.0,
      },
      version: 1,
    });

    // Switching to ONLY_PALETTE suppresses isAmountModified
    ditherState.selectMethod(DITHER_METHOD.ONLY_PALETTE);
    expect(ditherState.isAmountModified).toBe(false);

    ditherState.selectMethod(DITHER_METHOD.ATKINSON);
    expect(ditherState.isAmountModified).toBe(true);

    ditherState.resetAmount();
    expect(ditherState.amount).toBe(0.66);
    expect(ditherState.isAmountModified).toBe(false);
  });
});
