import { loadPersisted, savePersisted } from './persist.js';

// ---------------------------------------------------------------------------
// Constants & Pure Helpers
// ---------------------------------------------------------------------------

export const ASPECT_RATIOS = [
  { id: 'original', label: 'ORIGINAL', value: null },
  { id: '1:1', label: '1:1', value: 1 },
  { id: '16:9', label: '16:9', value: 9 / 16 },
  { id: '4:3', label: '4:3', value: 3 / 4 },
  { id: '3:2', label: '3:2', value: 2 / 3 },
];

const LEGACY_RATIO_MAP = {
  '9:16': '16:9',
  '3:4': '4:3',
  '2:3': '3:2',
};

export const WIDTH_MIN = 16;
export const WIDTH_MAX = 2048;
export const DEFAULT_WIDTH = 384; // Standard 58mm thermal receipt printer width

export const SCALE_CONFIG = {
  min: 1,
  max: 5,
  step: 1,
  default: 1,
};

export const ADJUSTMENT_CONTROLS = {
  gamma: {
    label: 'GAMMA',
    min: 0.3,
    max: 3.0,
    step: 0.02,
    default: 1.0,
    decimals: 2,
  },
  blacks: {
    label: 'BLACKS',
    min: -0.5,
    max: 0.5,
    step: 0.02,
    default: 0.0,
    decimals: 2,
  },
  whites: {
    label: 'WHITES',
    min: -0.5,
    max: 0.5,
    step: 0.02,
    default: 0.0,
    decimals: 2,
  },
  contrast: {
    label: 'CONTRAST',
    min: -100,
    max: 500,
    step: 1,
    default: 0,
    decimals: 0,
  },
};

export const DITHER_METHOD = {
  ONLY_PALETTE: 'only_palette',
  FLOYD_STEINBERG: 'floyd_steinberg',
  JJN: 'jjn',
  STUCKI: 'stucki',
  ATKINSON: 'atkinson',
  BURKES: 'burkes',
  SIERRA: 'sierra',
  ORDERED_BAYER: 'ordered_bayer',
  RANDOM: 'random',
};

export const DITHER_CONTROLS = {
  amount: {
    min: 0.0,
    max: 1.0,
    step: 0.02,
    default: 0.66,
  },
  matrixScale: {
    min: 1,
    max: 8,
    step: 1,
    default: 1,
  },
  seed: {
    min: 0.0,
    max: 100.0,
    step: 0.1,
    default: 1.0,
  },
};

const VALID_RATIOS = new Set(ASPECT_RATIOS.map((r) => r.id));
const VALID_DITHER_METHODS = new Set(Object.values(DITHER_METHOD));
const LEGACY_SIERRA_METHODS = new Set(['two_row_sierra', 'sierra_lite']);

function toFiniteNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.trim() !== '') {
    const num = Number(v);
    return Number.isFinite(num) ? num : NaN;
  }
  return NaN;
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function snap(v, cfg) {
  const num = toFiniteNumber(v);
  if (!Number.isFinite(num)) return cfg.default;
  const stepped =
    cfg.min < 0 && cfg.max > 0
      ? Math.round(num / cfg.step) * cfg.step
      : Math.round((num - cfg.min) / cfg.step) * cfg.step + cfg.min;
  const clamped = clamp(Number(stepped.toFixed(6)), cfg.min, cfg.max);
  return Math.abs(clamped) < 1e-6 ? 0 : clamped;
}

/**
 * Computes center-crop rectangle, exact divisible output dimensions (subtracting
 * any remainder so width & height are always perfectly divisible by pixel scale),
 * and the internal dither grid dimensions (outWidth / scale × outHeight / scale).
 */
export function computeResizePlan(srcW, srcH, ratioId, targetWidth, scale) {
  const rawW = toFiniteNumber(srcW);
  const rawH = toFiniteNumber(srcH);
  const w = Math.max(1, Math.round(Number.isFinite(rawW) && rawW > 0 ? rawW : 1));
  const h = Math.max(1, Math.round(Number.isFinite(rawH) && rawH > 0 ? rawH : 1));
  const srcRatio = w / h;

  const ratioObj = ASPECT_RATIOS.find((r) => r.id === ratioId);
  const desiredRatio = ratioObj?.value || srcRatio;

  let sx = 0;
  let sy = 0;
  let sw = w;
  let sh = h;

  if (ratioObj?.value) {
    if (srcRatio > desiredRatio) {
      sw = Math.max(1, Math.round(h * desiredRatio));
      sx = Math.floor((w - sw) / 2);
    } else if (srcRatio < desiredRatio) {
      sh = Math.max(1, Math.round(w / desiredRatio));
      sy = Math.floor((h - sh) / 2);
    }
  }

  const rawTargetW = toFiniteNumber(targetWidth);
  const clampedWidth = clamp(
    Math.round(Number.isFinite(rawTargetW) ? rawTargetW : DEFAULT_WIDTH),
    WIDTH_MIN,
    WIDTH_MAX
  );
  const rawScale = toFiniteNumber(scale);
  const pixelScale = clamp(
    Math.round(Number.isFinite(rawScale) ? rawScale : SCALE_CONFIG.default),
    SCALE_CONFIG.min,
    SCALE_CONFIG.max
  );

  const effectiveRatio = sw / sh;
  const baseWidth = clampedWidth;
  const baseHeight = Math.max(1, Math.round(baseWidth / effectiveRatio));

  // Subtract remainder so both dimensions are strictly divisible by pixelScale
  const outWidth = Math.max(pixelScale, baseWidth - (baseWidth % pixelScale));
  const outHeight = Math.max(pixelScale, baseHeight - (baseHeight % pixelScale));

  const ditherWidth = Math.max(1, Math.round(outWidth / pixelScale));
  const ditherHeight = Math.max(1, Math.round(outHeight / pixelScale));

  return {
    crop: { sx, sy, sw, sh },
    baseWidth,
    baseHeight,
    pixelScale,
    ditherWidth,
    ditherHeight,
    outWidth,
    outHeight,
  };
}

// ---------------------------------------------------------------------------
// Resize State (persisted under 'receipt-cam:resize' v3)
// ---------------------------------------------------------------------------

const RESIZE_KEY = 'receipt-cam:resize';
const RESIZE_VERSION = 3;
const RESIZE_DEFAULTS = {
  ratio: '4:3',
  width: DEFAULT_WIDTH,
  scale: SCALE_CONFIG.default,
};

export function sanitizeResize(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const mappedRatio = LEGACY_RATIO_MAP[s.ratio] || s.ratio;
  const ratio = VALID_RATIOS.has(mappedRatio) ? mappedRatio : RESIZE_DEFAULTS.ratio;
  const parsedW = Math.round(toFiniteNumber(s.width));
  const width = Number.isFinite(parsedW)
    ? clamp(parsedW, WIDTH_MIN, WIDTH_MAX)
    : RESIZE_DEFAULTS.width;
  const parsedScale = toFiniteNumber(s.scale);
  const scale =
    Number.isInteger(parsedScale) &&
    parsedScale >= SCALE_CONFIG.min &&
    parsedScale <= SCALE_CONFIG.max
      ? parsedScale
      : SCALE_CONFIG.default;
  return { ratio, width, scale };
}

class ResizeState {
  ratio = $state(RESIZE_DEFAULTS.ratio);
  width = $state(RESIZE_DEFAULTS.width);
  scale = $state(RESIZE_DEFAULTS.scale);

  #isModified = $derived(
    this.ratio !== RESIZE_DEFAULTS.ratio ||
      this.width !== RESIZE_DEFAULTS.width ||
      this.scale !== RESIZE_DEFAULTS.scale
  );

  constructor() {
    const loaded = sanitizeResize(
      loadPersisted(RESIZE_KEY, RESIZE_VERSION, RESIZE_DEFAULTS, (persisted) => {
        const s = persisted || {};
        return {
          ...s,
          ratio: s.ratio === 'original' ? RESIZE_DEFAULTS.ratio : s.ratio,
        };
      })
    );
    this.ratio = loaded.ratio;
    this.width = loaded.width;
    this.scale = loaded.scale;
  }

  get isModified() {
    return this.#isModified;
  }

  #save() {
    savePersisted(RESIZE_KEY, RESIZE_VERSION, {
      ratio: this.ratio,
      width: this.width,
      scale: this.scale,
    });
  }

  setRatio(ratio) {
    if (!VALID_RATIOS.has(ratio)) return;
    this.ratio = ratio;
    this.#save();
  }

  setWidth(width) {
    const parsed = Math.round(toFiniteNumber(width));
    if (!Number.isFinite(parsed)) return;
    this.width = clamp(parsed, WIDTH_MIN, WIDTH_MAX);
    this.#save();
  }

  setScale(scale) {
    const parsed = Math.round(toFiniteNumber(scale));
    if (!Number.isFinite(parsed)) return;
    this.scale = clamp(parsed, SCALE_CONFIG.min, SCALE_CONFIG.max);
    this.#save();
  }

  isKeyModified(key) {
    if (key === 'ratio') return this.ratio !== RESIZE_DEFAULTS.ratio;
    if (key === 'width') return this.width !== RESIZE_DEFAULTS.width;
    if (key === 'scale') return this.scale !== RESIZE_DEFAULTS.scale;
    return false;
  }

  resetKey(key) {
    if (key === 'ratio') {
      this.ratio = RESIZE_DEFAULTS.ratio;
      this.#save();
    } else if (key === 'width') {
      this.width = RESIZE_DEFAULTS.width;
      this.#save();
    } else if (key === 'scale') {
      this.scale = RESIZE_DEFAULTS.scale;
      this.#save();
    }
  }
}

export const resizeState = new ResizeState();

// ---------------------------------------------------------------------------
// Adjustments State (persisted under 'receipt-cam:adjustments' v1)
// ---------------------------------------------------------------------------

const ADJUSTMENTS_KEY = 'receipt-cam:adjustments';
const ADJUSTMENTS_VERSION = 1;
const ADJUSTMENTS_DEFAULTS = {
  gamma: ADJUSTMENT_CONTROLS.gamma.default,
  blacks: ADJUSTMENT_CONTROLS.blacks.default,
  whites: ADJUSTMENT_CONTROLS.whites.default,
  contrast: ADJUSTMENT_CONTROLS.contrast.default,
};

class AdjustmentsState {
  gamma = $state(ADJUSTMENTS_DEFAULTS.gamma);
  blacks = $state(ADJUSTMENTS_DEFAULTS.blacks);
  whites = $state(ADJUSTMENTS_DEFAULTS.whites);
  contrast = $state(ADJUSTMENTS_DEFAULTS.contrast);

  #isModified = $derived(
    Math.abs(this.gamma - ADJUSTMENT_CONTROLS.gamma.default) > 1e-6 ||
      Math.abs(this.blacks - ADJUSTMENT_CONTROLS.blacks.default) > 1e-6 ||
      Math.abs(this.whites - ADJUSTMENT_CONTROLS.whites.default) > 1e-6 ||
      Math.abs(this.contrast - ADJUSTMENT_CONTROLS.contrast.default) > 1e-6
  );

  constructor() {
    const loaded = loadPersisted(
      ADJUSTMENTS_KEY,
      ADJUSTMENTS_VERSION,
      ADJUSTMENTS_DEFAULTS
    );
    this.gamma = snap(loaded.gamma, ADJUSTMENT_CONTROLS.gamma);
    this.blacks = snap(loaded.blacks, ADJUSTMENT_CONTROLS.blacks);
    this.whites = snap(loaded.whites, ADJUSTMENT_CONTROLS.whites);
    this.contrast = snap(loaded.contrast, ADJUSTMENT_CONTROLS.contrast);
  }

  get isModified() {
    return this.#isModified;
  }

  #save() {
    savePersisted(ADJUSTMENTS_KEY, ADJUSTMENTS_VERSION, {
      gamma: this.gamma,
      blacks: this.blacks,
      whites: this.whites,
      contrast: this.contrast,
    });
  }

  set(key, val) {
    const cfg = ADJUSTMENT_CONTROLS[key];
    if (!cfg) return;
    this[key] = snap(val, cfg);
    this.#save();
  }

  resetKey(key) {
    const cfg = ADJUSTMENT_CONTROLS[key];
    if (!cfg) return;
    this[key] = cfg.default;
    this.#save();
  }

  isKeyModified(key) {
    const cfg = ADJUSTMENT_CONTROLS[key];
    if (!cfg) return false;
    return Math.abs(this[key] - cfg.default) > 1e-6;
  }
}

export const adjustmentsState = new AdjustmentsState();

// ---------------------------------------------------------------------------
// Dither State (persisted under 'receipt-cam:dither' v1)
// ---------------------------------------------------------------------------

const DITHER_KEY = 'receipt-cam:dither';
const DITHER_VERSION = 1;
const DITHER_DEFAULTS = {
  enabled: true,
  method: DITHER_METHOD.FLOYD_STEINBERG,
  amount: DITHER_CONTROLS.amount.default,
  matrixScale: DITHER_CONTROLS.matrixScale.default,
  seed: DITHER_CONTROLS.seed.default,
};

class DitherState {
  enabled = $state(DITHER_DEFAULTS.enabled);
  method = $state(DITHER_DEFAULTS.method);
  amount = $state(DITHER_DEFAULTS.amount);
  matrixScale = $state(DITHER_DEFAULTS.matrixScale);
  seed = $state(DITHER_DEFAULTS.seed);

  #isAmountModified = $derived(
    this.method !== DITHER_METHOD.ONLY_PALETTE &&
      Math.abs(this.amount - DITHER_CONTROLS.amount.default) > 1e-6
  );

  #isControlsModified = $derived(this.method !== DITHER_DEFAULTS.method);

  constructor() {
    const loaded = loadPersisted(DITHER_KEY, DITHER_VERSION, DITHER_DEFAULTS);
    this.enabled = true;
    if (loaded.enabled === false) {
      this.method = DITHER_METHOD.ONLY_PALETTE;
    } else if (LEGACY_SIERRA_METHODS.has(loaded.method)) {
      this.method = DITHER_METHOD.SIERRA;
    } else {
      this.method = VALID_DITHER_METHODS.has(loaded.method)
        ? loaded.method
        : DITHER_DEFAULTS.method;
    }
    this.amount = snap(loaded.amount, DITHER_CONTROLS.amount);
    this.matrixScale = DITHER_CONTROLS.matrixScale.default;
    this.seed = DITHER_CONTROLS.seed.default;
  }

  get isAmountModified() {
    return this.#isAmountModified;
  }

  get isControlsModified() {
    return this.#isControlsModified;
  }

  #save() {
    savePersisted(DITHER_KEY, DITHER_VERSION, {
      enabled: this.enabled,
      method: this.method,
      amount: this.amount,
      matrixScale: this.matrixScale,
      seed: this.seed,
    });
  }

  selectMethod(id) {
    if (!VALID_DITHER_METHODS.has(id)) return;
    this.enabled = true;
    this.method = id;
    this.#save();
  }

  setAmount(amount) {
    this.amount = snap(amount, DITHER_CONTROLS.amount);
    this.#save();
  }

  resetAmount() {
    this.amount = DITHER_CONTROLS.amount.default;
    this.#save();
  }
}

export const ditherState = new DitherState();
