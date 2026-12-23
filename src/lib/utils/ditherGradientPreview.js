import { DITHER_METHOD } from '../state/settings.svelte.js';

const PREVIEW_WIDTH = 64;
const PREVIEW_HEIGHT = 64;

const BAYER_8X8 = [
   0, 32,  8, 40,  2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44,  4, 36, 14, 46,  6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
   3, 35, 11, 43,  1, 33,  9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47,  7, 39, 13, 45,  5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
];

const DIFFUSION_KERNELS = {
  [DITHER_METHOD.FLOYD_STEINBERG]: {
    divisor: 16,
    taps: [
      [1, 0, 7],
      [-1, 1, 3],
      [0, 1, 5],
      [1, 1, 1],
    ],
  },
  [DITHER_METHOD.ATKINSON]: {
    divisor: 8,
    taps: [
      [1, 0, 1],
      [2, 0, 1],
      [-1, 1, 1],
      [0, 1, 1],
      [1, 1, 1],
      [0, 2, 1],
    ],
  },
  [DITHER_METHOD.JJN]: {
    divisor: 48,
    taps: [
      [1, 0, 7],
      [2, 0, 5],
      [-2, 1, 3],
      [-1, 1, 5],
      [0, 1, 7],
      [1, 1, 5],
      [2, 1, 3],
      [-2, 2, 1],
      [-1, 2, 3],
      [0, 2, 5],
      [1, 2, 3],
      [2, 2, 1],
    ],
  },
  [DITHER_METHOD.STUCKI]: {
    divisor: 42,
    taps: [
      [1, 0, 8],
      [2, 0, 4],
      [-2, 1, 2],
      [-1, 1, 4],
      [0, 1, 8],
      [1, 1, 4],
      [2, 1, 2],
      [-2, 2, 1],
      [-1, 2, 2],
      [0, 2, 4],
      [1, 2, 2],
      [2, 2, 1],
    ],
  },
  [DITHER_METHOD.BURKES]: {
    divisor: 32,
    taps: [
      [1, 0, 8],
      [2, 0, 4],
      [-2, 1, 2],
      [-1, 1, 4],
      [0, 1, 8],
      [1, 1, 4],
      [2, 1, 2],
    ],
  },
  [DITHER_METHOD.SIERRA]: {
    divisor: 32,
    taps: [
      [1, 0, 5],
      [2, 0, 3],
      [-2, 1, 2],
      [-1, 1, 4],
      [0, 1, 5],
      [1, 1, 4],
      [2, 1, 2],
      [-1, 2, 2],
      [0, 2, 3],
      [1, 2, 2],
    ],
  },
};

const cache = new Map();

function createGradientBuffer(width, height) {
  const buf = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      buf[y * width + x] = (x / (width - 1)) * 255;
    }
  }
  return buf;
}

function renderDitherGradient(methodId) {
  if (typeof document === 'undefined') return '';
  const width = PREVIEW_WIDTH;
  const height = PREVIEW_HEIGHT;
  const buf = createGradientBuffer(width, height);
  const out = new Uint8Array(width * height);

  if (methodId === DITHER_METHOD.ONLY_PALETTE) {
    for (let i = 0; i < buf.length; i++) {
      out[i] = buf[i] < 128 ? 0 : 255;
    }
  } else if (methodId === DITHER_METHOD.ORDERED_BAYER) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const threshold = ((BAYER_8X8[(y % 8) * 8 + (x % 8)] + 0.5) / 64) * 255;
        out[y * width + x] = buf[y * width + x] < threshold ? 0 : 255;
      }
    }
  } else if (methodId === DITHER_METHOD.RANDOM) {
    let seed = 42857;
    const rng = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < buf.length; i++) {
      const threshold = 128 + (rng() - 0.5) * 255 * 0.75;
      out[i] = buf[i] < threshold ? 0 : 255;
    }
  } else {
    const kernel =
      DIFFUSION_KERNELS[methodId] || DIFFUSION_KERNELS[DITHER_METHOD.FLOYD_STEINBERG];
    const { divisor, taps } = kernel;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const oldVal = buf[idx];
        const newVal = oldVal < 128 ? 0 : 255;
        out[idx] = newVal;
        const err = (oldVal - newVal) / divisor;

        for (let t = 0; t < taps.length; t++) {
          const nx = x + taps[t][0];
          const ny = y + taps[t][1];
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
            buf[ny * width + nx] += err * taps[t][2];
          }
        }
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;

  for (let i = 0; i < out.length; i++) {
    const val = out[i];
    const p = i * 4;
    data[p] = val;
    data[p + 1] = val;
    data[p + 2] = val;
    data[p + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

export function getDitherPreview(methodId) {
  if (cache.has(methodId)) {
    return cache.get(methodId);
  }
  const url = renderDitherGradient(methodId);
  if (url) {
    cache.set(methodId, url);
  }
  return url;
}
