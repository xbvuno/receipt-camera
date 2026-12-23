import init, {
  Image as WasmImage,
  Filters,
  Dithering,
  Palette as WasmPalette,
  Backend,
} from 'ddot-wasm';
import wasmUrl from 'ddot-wasm/ddot_wasm_bg.wasm?url';

let wasmInitPromise = null;
let filtersCache = null;
let algorithmsCache = null;
let bwPaletteCache = null;
let scratchCanvas = null;
let scratchCtx = null;

// Cached cropped & resized base pixels (dw × dh) for static imported images so
// adjustment & dither slider drags never re-transfer or re-scale the source photo.
let cachedBaseKey = null;
let cachedBasePixels = null;
let cachedBaseWidth = 0;
let cachedBaseHeight = 0;

// Strictly 1-bit Black & White palette
const BW_COLORS = [
  { r: 0, g: 0, b: 0, a: 255 },
  { r: 255, g: 255, b: 255, a: 255 },
];

function ensureWasmInit() {
  if (!wasmInitPromise) {
    wasmInitPromise = init({ module_or_path: wasmUrl })
      .then(() => {
        bwPaletteCache = new WasmPalette(BW_COLORS);
      })
      .catch((err) => {
        wasmInitPromise = null;
        throw err;
      });
  }
  return wasmInitPromise;
}

function getScratchContext(width, height) {
  if (!scratchCanvas) {
    scratchCanvas = new OffscreenCanvas(width, height);
    scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!scratchCtx) {
      scratchCanvas = null;
      throw new Error('OffscreenCanvas 2D context unavailable');
    }
  } else if (scratchCanvas.width !== width || scratchCanvas.height !== height) {
    scratchCanvas.width = width;
    scratchCanvas.height = height;
  }
  return scratchCtx;
}

self.onmessage = async (event) => {
  const {
    gen,
    source,
    reuseBase = false,
    cacheBase = false,
    baseKey = null,
    crop,
    ditherWidth,
    ditherHeight,
    outWidth,
    outHeight,
    pixelScale = 1,
    adjustments,
    dither,
  } = event.data;

  let wasmImage = null;

  try {
    await ensureWasmInit();

    const rawScale = Number(pixelScale);
    const scale = Math.max(
      1,
      Math.min(5, Math.round(Number.isFinite(rawScale) ? rawScale : 1))
    );
    const rawDw = Number(ditherWidth ?? outWidth);
    const rawDh = Number(ditherHeight ?? outHeight);
    const dw = Math.max(1, Math.round(Number.isFinite(rawDw) && rawDw > 0 ? rawDw : 1));
    const dh = Math.max(1, Math.round(Number.isFinite(rawDh) && rawDh > 0 ? rawDh : 1));
    const finalW = dw * scale;
    const finalH = dh * scale;

    let imgData;
    if (
      reuseBase &&
      cachedBasePixels &&
      cachedBaseKey === baseKey &&
      cachedBaseWidth === dw &&
      cachedBaseHeight === dh
    ) {
      imgData = new ImageData(new Uint8ClampedArray(cachedBasePixels), dw, dh);
    } else if (!source) {
      cachedBaseKey = null;
      cachedBasePixels = null;
      cachedBaseWidth = 0;
      cachedBaseHeight = 0;
      self.postMessage({ gen, cacheMiss: true });
      return;
    } else {
      const sx = Math.max(0, Math.round(crop?.sx ?? 0));
      const sy = Math.max(0, Math.round(crop?.sy ?? 0));
      const sw = Math.max(1, Math.round(crop?.sw ?? source.width));
      const sh = Math.max(1, Math.round(crop?.sh ?? source.height));

      const ctx = getScratchContext(dw, dh);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'medium';
      ctx.clearRect(0, 0, dw, dh);
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
      imgData = ctx.getImageData(0, 0, dw, dh);

      if (cacheBase && baseKey) {
        cachedBaseKey = baseKey;
        cachedBasePixels = new Uint8ClampedArray(imgData.data);
        cachedBaseWidth = dw;
        cachedBaseHeight = dh;
      } else {
        cachedBaseKey = null;
        cachedBasePixels = null;
        cachedBaseWidth = 0;
        cachedBaseHeight = 0;
      }
    }

    wasmImage = new WasmImage(imgData);

    if (!filtersCache) {
      filtersCache = Filters.getFilters();
    }

    const adjustmentFilter = filtersCache.adjustment;
    if (adjustmentFilter && adjustments) {
      await adjustmentFilter.apply(
        wasmImage,
        {
          gamma: adjustments.gamma,
          blacks: adjustments.blacks,
          whites: adjustments.whites,
          contrast: adjustments.contrast,
          saturation: 0,
          hue: 0,
        },
        Backend.AUTO
      );
    }

    if (dither) {
      if (!algorithmsCache) {
        algorithmsCache = Dithering.getAlgorithms();
      }
      const methodName = dither.method === 'ordered_bayer' ? 'bayer' : dither.method;
      const alg = algorithmsCache.find((a) => a.name === methodName);
      if (alg) {
        await alg.apply(wasmImage, bwPaletteCache, {
          amount: dither.amount,
          matrixScale: dither.matrixScale,
          seed: dither.seed,
        });
      }
    }

    const srcPixels = wasmImage.pixels;
    let outputPixels;

    if (scale === 1) {
      outputPixels = new Uint8ClampedArray(dw * dh * 4);
      for (let i = 0; i < outputPixels.length; i += 4) {
        outputPixels[i + 3] = srcPixels[i] < 128 ? 255 : 0;
      }
    } else {
      // Expand each dither pixel into a perfect scale × scale square block
      outputPixels = new Uint8ClampedArray(finalW * finalH * 4);
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          const srcIdx = (y * dw + x) * 4;
          if (srcPixels[srcIdx] >= 128) continue;

          const baseY = y * scale;
          const baseX = x * scale;
          for (let dy = 0; dy < scale; dy++) {
            const rowOffset = (baseY + dy) * finalW;
            for (let dx = 0; dx < scale; dx++) {
              outputPixels[(rowOffset + baseX + dx) * 4 + 3] = 255;
            }
          }
        }
      }
    }

    self.postMessage(
      {
        gen,
        pixels: outputPixels.buffer,
        width: finalW,
        height: finalH,
      },
      [outputPixels.buffer]
    );
  } catch (err) {
    self.postMessage({
      gen,
      error: err instanceof Error ? err.message : 'WASM processing failed',
    });
  } finally {
    if (source) {
      try { source.close(); } catch { /* ignore */ }
    }
    if (wasmImage) {
      try { wasmImage.free(); } catch { /* ignore */ }
    }
  }
};
