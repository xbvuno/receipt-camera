import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DitherEngine } from '../src/lib/engine/DitherEngine.js';
import { mediaSession } from '../src/lib/state/mediaSession.svelte.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeParams(overrides = {}) {
  return {
    ratio: '4:3',
    width: 384,
    scale: 1,
    adjustments: { gamma: 1, blacks: 0, whites: 0, contrast: 0 },
    dither: { method: 'floyd_steinberg', amount: 0.66, matrixScale: 1, seed: 1 },
    ...overrides,
  };
}

function makePixelBuffer(width, height, fill = 255) {
  const arr = new Uint8ClampedArray(width * height * 4);
  arr.fill(fill);
  return arr.buffer;
}

class MockWorker {
  static instances = [];

  constructor() {
    this.onmessage = null;
    this.onerror = null;
    this.posted = [];
    this.terminated = false;
    this.postMessageImpl = null;
    MockWorker.instances.push(this);
  }

  postMessage(data, transfer) {
    if (this.postMessageImpl) {
      this.postMessageImpl(data, transfer);
    }
    this.posted.push({ data, transfer });
  }

  terminate() {
    this.terminated = true;
  }

  emitMessage(data) {
    this.onmessage?.({ data });
  }

  emitError(err = new Error('worker crashed')) {
    this.onerror?.(err);
  }
}

function createMock2DContext(opsLog = []) {
  return {
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    save: vi.fn(() => opsLog.push(['save'])),
    restore: vi.fn(() => opsLog.push(['restore'])),
    translate: vi.fn((x, y) => opsLog.push(['translate', x, y])),
    scale: vi.fn((x, y) => opsLog.push(['scale', x, y])),
    rotate: vi.fn((rad) => opsLog.push(['rotate', rad])),
    drawImage: vi.fn((...args) => opsLog.push(['drawImage', ...args.slice(1)])),
    putImageData: vi.fn((imgData, x, y) => opsLog.push(['putImageData', imgData.width, imgData.height, x, y])),
  };
}

describe('DitherEngine', () => {
  let originalWorker;
  let originalCreateImageBitmap;
  let originalImageData;
  let createdBitmaps;
  let canvasContexts;

  beforeEach(() => {
    MockWorker.instances = [];
    createdBitmaps = [];
    canvasContexts = new WeakMap();

    originalWorker = globalThis.Worker;
    originalCreateImageBitmap = globalThis.createImageBitmap;
    originalImageData = globalThis.ImageData;

    globalThis.Worker = MockWorker;
    globalThis.ImageData = class MockImageData {
      constructor(data, width, height) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    };
    globalThis.createImageBitmap = vi.fn(async (src) => {
      const bmp = {
        width: src.width,
        height: src.height,
        close: vi.fn(),
      };
      createdBitmaps.push(bmp);
      return bmp;
    });

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function () {
      let ctx = canvasContexts.get(this);
      if (!ctx) {
        ctx = createMock2DContext();
        canvasContexts.set(this, ctx);
      }
      return ctx;
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});

    mediaSession.dispose();
    mediaSession.mode = 'camera';
    mediaSession.targetFps = 15;
    mediaSession.frameReady = false;
    mediaSession.freezePreview(-1e9);
  });

  afterEach(() => {
    vi.useRealTimers();
    mediaSession.dispose();
    globalThis.Worker = originalWorker;
    if (originalCreateImageBitmap === undefined) {
      delete globalThis.createImageBitmap;
    } else {
      globalThis.createImageBitmap = originalCreateImageBitmap;
    }
    if (originalImageData === undefined) {
      delete globalThis.ImageData;
    } else {
      globalThis.ImageData = originalImageData;
    }
  });

  it('coalesces rapid renderSource calls to a single in-flight job plus latest pending', async () => {
    const engine = new DitherEngine();
    const worker = MockWorker.instances[0];
    const displayCanvas = document.createElement('canvas');
    engine.attachCanvas(displayCanvas);

    const staticImg = { width: 600, height: 800, close: vi.fn() };
    engine.renderSource(staticImg, makeParams({ dither: { method: 'floyd_steinberg', amount: 0.2 } }));
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));

    // Fire 3 updates while worker is busy -> zero extra dispatches yet
    engine.renderSource(staticImg, makeParams({ dither: { method: 'atkinson', amount: 0.4 } }));
    engine.renderSource(staticImg, makeParams({ dither: { method: 'burkes', amount: 0.6 } }));
    engine.renderSource(staticImg, makeParams({ dither: { method: 'sierra', amount: 0.9 } }));
    expect(worker.posted).toHaveLength(1);

    // Complete first worker message -> dispatches exactly ONE coalesced message with latest params
    const first = worker.posted[0].data;
    worker.emitMessage({
      gen: first.gen,
      width: first.outWidth,
      height: first.outHeight,
      pixels: makePixelBuffer(first.outWidth, first.outHeight),
    });

    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    expect(worker.posted[1].data.dither).toEqual({ method: 'sierra', amount: 0.9 });

    // Complete second -> no more dispatches
    const second = worker.posted[1].data;
    worker.emitMessage({
      gen: second.gen,
      width: second.outWidth,
      height: second.outHeight,
      pixels: makePixelBuffer(second.outWidth, second.outHeight),
    });
    await Promise.resolve();
    expect(worker.posted).toHaveLength(2);

    engine.destroy();
  });

  it('discards stale worker responses via #modeGen and closes stale ImageBitmaps on invalidate/source switch', async () => {
    const engine = new DitherEngine();
    const worker = MockWorker.instances[0];
    const displayCanvas = document.createElement('canvas');
    engine.attachCanvas(displayCanvas);
    const displayCtx = displayCanvas.getContext('2d');

    // Part 1: Stale worker message discarded after invalidate()
    const imgA = { width: 600, height: 800 };
    engine.renderSource(imgA, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    const genA = worker.posted[0].data.gen;

    engine.invalidate();
    worker.emitMessage({
      gen: genA,
      width: 384,
      height: 512,
      pixels: makePixelBuffer(384, 512),
    });
    expect(displayCtx.putImageData).not.toHaveBeenCalled();
    expect(mediaSession.frameReady).toBe(false);

    // Part 2: Stale ImageBitmap resolved AFTER modeGen bumped is closed cleanly and never posted
    const pendingBmp = deferred();
    const staleBmp = { width: 600, height: 800, close: vi.fn() };
    const freshBmp = { width: 400, height: 600, close: vi.fn() };
    let callIdx = 0;
    globalThis.createImageBitmap = vi.fn(() =>
      ++callIdx === 1 ? pendingBmp.promise : Promise.resolve(freshBmp)
    );

    const imgB = { width: 600, height: 800 };
    const imgC = { width: 400, height: 600 };

    engine.renderSource(imgB, makeParams());
    // While createImageBitmap(imgB) is pending, switch source -> bumps #modeGen and sets #pending
    engine.renderSource(imgC, makeParams());

    pendingBmp.resolve(staleBmp);
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));

    expect(staleBmp.close).toHaveBeenCalledTimes(1);
    expect(worker.posted[1].data.source).toBe(freshBmp);
    expect(worker.posted[1].data.gen).toBeGreaterThan(genA);

    engine.destroy();
  });

  it('uses reuseBase: true fast path for static images and auto-recovers on { cacheMiss: true }', async () => {
    const engine = new DitherEngine();
    const worker = MockWorker.instances[0];
    const displayCanvas = document.createElement('canvas');
    engine.attachCanvas(displayCanvas);

    const staticImg = { width: 600, height: 800 };
    engine.renderSource(staticImg, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));

    expect(worker.posted[0].data.reuseBase).toBe(false);
    expect(worker.posted[0].data.cacheBase).toBe(true);
    expect(worker.posted[0].transfer).toHaveLength(1);
    expect(globalThis.createImageBitmap).toHaveBeenCalledTimes(1);

    const p0 = worker.posted[0].data;
    worker.emitMessage({
      gen: p0.gen,
      width: p0.outWidth,
      height: p0.outHeight,
      pixels: makePixelBuffer(p0.outWidth, p0.outHeight),
    });

    // Re-render same static image with updated adjustments (same crop/resize -> same baseKey)
    engine.renderSource(
      staticImg,
      makeParams({ adjustments: { gamma: 1.5, blacks: 0.1, whites: 0, contrast: 20 } })
    );
    expect(worker.posted).toHaveLength(2);
    expect(worker.posted[1].data.reuseBase).toBe(true);
    expect(worker.posted[1].data.source).toBeUndefined();
    expect(worker.posted[1].transfer).toBeUndefined();
    expect(globalThis.createImageBitmap).toHaveBeenCalledTimes(1);

    // Worker signals cacheMiss -> engine clears cache and re-sends full bitmap automatically
    worker.emitMessage({ gen: worker.posted[1].data.gen, cacheMiss: true });
    await vi.waitFor(() => expect(worker.posted).toHaveLength(3));

    expect(worker.posted[2].data.reuseBase).toBe(false);
    expect(worker.posted[2].data.cacheBase).toBe(true);
    expect(worker.posted[2].transfer).toHaveLength(1);
    expect(globalThis.createImageBitmap).toHaveBeenCalledTimes(2);

    engine.destroy();
  });

  it('never sets reuseBase: true for HTMLCanvasElement frames', async () => {
    const engine = new DitherEngine();
    const worker = MockWorker.instances[0];

    const liveCanvas = document.createElement('canvas');
    liveCanvas.width = 480;
    liveCanvas.height = 640;

    engine.renderSource(liveCanvas, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.posted[0].data.reuseBase).toBe(false);
    expect(worker.posted[0].data.cacheBase).toBe(false);
    expect(worker.posted[0].data.baseKey).toBeNull();

    worker.emitMessage({
      gen: worker.posted[0].data.gen,
      width: worker.posted[0].data.outWidth,
      height: worker.posted[0].data.outHeight,
      pixels: makePixelBuffer(worker.posted[0].data.outWidth, worker.posted[0].data.outHeight),
    });

    // Second render of the exact same HTMLCanvasElement instance with identical params
    engine.renderSource(liveCanvas, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    expect(worker.posted[1].data.reuseBase).toBe(false);
    expect(worker.posted[1].data.cacheBase).toBe(false);
    expect(worker.posted[1].data.baseKey).toBeNull();
    expect(globalThis.createImageBitmap).toHaveBeenCalledTimes(2);

    engine.destroy();
  });

  it('clears cached base key and drains #pending on worker.onerror', async () => {
    const engine = new DitherEngine();
    const worker = MockWorker.instances[0];
    const staticImg = { width: 600, height: 800 };

    // Populate baseKey cache
    engine.renderSource(staticImg, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.emitMessage({
      gen: worker.posted[0].data.gen,
      width: worker.posted[0].data.outWidth,
      height: worker.posted[0].data.outHeight,
      pixels: makePixelBuffer(worker.posted[0].data.outWidth, worker.posted[0].data.outHeight),
    });

    // Start fast-path render (busy), queue another pending render
    engine.renderSource(staticImg, makeParams({ dither: { method: 'jjn', amount: 0.5 } }));
    expect(worker.posted).toHaveLength(2);
    expect(worker.posted[1].data.reuseBase).toBe(true);

    engine.renderSource(staticImg, makeParams({ dither: { method: 'stucki', amount: 0.8 } }));
    expect(worker.posted).toHaveLength(2);

    // Crash worker -> must clear cache & drain pending with reuseBase: false
    worker.emitError();
    await vi.waitFor(() => expect(worker.posted).toHaveLength(3));
    expect(worker.posted[2].data.reuseBase).toBe(false);
    expect(worker.posted[2].data.dither).toEqual({ method: 'stucki', amount: 0.8 });

    engine.destroy();
  });

  it('closes transferableBitmap cleanly when worker.postMessage throws and stays operational', async () => {
    const engine = new DitherEngine();
    const worker = MockWorker.instances[0];
    const staticImg = { width: 600, height: 800 };

    let shouldThrow = true;
    worker.postMessageImpl = () => {
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('DataCloneError');
      }
    };

    engine.renderSource(staticImg, makeParams());
    await vi.waitFor(() => expect(createdBitmaps).toHaveLength(1));
    await Promise.resolve();

    expect(createdBitmaps[0].close).toHaveBeenCalledTimes(1);
    expect(worker.posted).toHaveLength(0);

    // Engine recovered (#busy = false, cache cleared) so next render succeeds cleanly
    engine.renderSource(staticImg, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    expect(worker.posted[0].data.reuseBase).toBe(false);
    expect(createdBitmaps[1].close).not.toHaveBeenCalled();

    // Also verify postMessage throwing on reuseBase: true fast path clears cache & recovers
    const first = worker.posted[0].data;
    worker.emitMessage({
      gen: first.gen,
      width: first.outWidth,
      height: first.outHeight,
      pixels: makePixelBuffer(first.outWidth, first.outHeight),
    });

    let throwOnReuse = true;
    worker.postMessageImpl = (msg) => {
      if (throwOnReuse && msg.reuseBase) {
        throwOnReuse = false;
        throw new Error('postMessage failed');
      }
    };
    engine.renderSource(staticImg, makeParams({ adjustments: { gamma: 1.2, blacks: 0, whites: 0, contrast: 0 } }));
    // Next dispatch must fall back to reuseBase: false since cache was cleared
    engine.renderSource(staticImg, makeParams({ adjustments: { gamma: 1.4, blacks: 0, whites: 0, contrast: 0 } }));
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    expect(worker.posted[1].data.reuseBase).toBe(false);

    engine.destroy();
  });

  it('gates live camera frames during freezeUntil WITHOUT dropping static imported image renders', async () => {
    const engine = new DitherEngine();
    const worker = MockWorker.instances[0];
    const displayCanvas = document.createElement('canvas');
    engine.attachCanvas(displayCanvas);
    const displayCtx = displayCanvas.getContext('2d');

    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    // 1. Live camera frame during freeze window -> paint suppressed
    mediaSession.mode = 'camera';
    mediaSession.freezePreview(500); // freezeUntil = 1500
    const liveCanvas = document.createElement('canvas');
    liveCanvas.width = 480;
    liveCanvas.height = 640;

    engine.renderSource(liveCanvas, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    worker.emitMessage({
      gen: worker.posted[0].data.gen,
      width: 384,
      height: 512,
      pixels: makePixelBuffer(384, 512),
    });
    expect(displayCtx.putImageData).not.toHaveBeenCalled();
    expect(mediaSession.frameReady).toBe(false);

    // After freeze expires -> live camera frame paints
    now = 1600;
    engine.renderSource(liveCanvas, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(2));
    worker.emitMessage({
      gen: worker.posted[1].data.gen,
      width: 384,
      height: 512,
      pixels: makePixelBuffer(384, 512),
    });
    expect(displayCtx.putImageData).toHaveBeenCalledTimes(1);
    expect(mediaSession.frameReady).toBe(true);

    // 2. Static imported image while freezeUntil is active -> MUST still paint!
    mediaSession.mode = 'import';
    mediaSession.frameReady = false;
    mediaSession.freezePreview(500); // freezeUntil = 2100, now = 1600
    const staticBmp = { width: 600, height: 800 };

    engine.renderSource(staticBmp, makeParams());
    await vi.waitFor(() => expect(worker.posted).toHaveLength(3));
    worker.emitMessage({
      gen: worker.posted[2].data.gen,
      width: 384,
      height: 512,
      pixels: makePixelBuffer(384, 512),
    });
    expect(displayCtx.putImageData).toHaveBeenCalledTimes(2);
    expect(mediaSession.frameReady).toBe(true);

    engine.destroy();
  });

  describe('camera loop', () => {
    it('skips drawing when busy, rotates landscape 90deg + applies mirrorX/mirrorY, randomizes RANDOM seed, and zeroes frameCanvas on stop', async () => {
      vi.useFakeTimers();

      const createdVideos = [];
      const createdFrameCanvases = [];
      const frameOps = [];
      const origCreateElement = document.createElement.bind(document);

      vi.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
        const el = origCreateElement(tagName, options);
        if (tagName === 'video') {
          Object.defineProperty(el, 'readyState', { configurable: true, get: () => 2 });
          Object.defineProperty(el, 'videoWidth', { configurable: true, get: () => 1280 });
          Object.defineProperty(el, 'videoHeight', { configurable: true, get: () => 720 });
          createdVideos.push(el);
        } else if (tagName === 'canvas') {
          const ctx = createMock2DContext(frameOps);
          canvasContexts.set(el, ctx);
          createdFrameCanvases.push(el);
        }
        return el;
      });

      const randomSpy = vi
        .spyOn(Math, 'random')
        .mockReturnValueOnce(0.25)
        .mockReturnValueOnce(0.75);

      mediaSession.mode = 'camera';
      mediaSession.targetFps = 15; // ~67ms per tick
      mediaSession.freezePreview(-1000);
      const registerSpy = vi.spyOn(mediaSession, 'registerVideo');

      const engine = new DitherEngine();
      const worker = MockWorker.instances[0];
      const baseParams = makeParams({
        dither: { method: 'random', amount: 0.66, matrixScale: 1, seed: 1 },
      });

      const fakeStream = { id: 'cam-stream', getTracks: () => [], getVideoTracks: () => [] };
      engine.startCameraLoop(
        fakeStream,
        () => ({ x: true, y: true }),
        () => baseParams
      );

      expect(registerSpy).toHaveBeenCalledTimes(1);
      expect(createdVideos).toHaveLength(1);
      expect(createdFrameCanvases).toHaveLength(1);

      const frameCanvas = createdFrameCanvases[0];
      // Landscape 1280x720 auto-rotated to portrait 720x1280
      expect(frameCanvas.width).toBe(720);
      expect(frameCanvas.height).toBe(1280);

      // Verify exact transform order: save -> mirrorX -> mirrorY -> rotate 90deg -> drawImage -> restore
      expect(frameOps).toEqual([
        ['save'],
        ['translate', 720, 0],
        ['scale', -1, 1],
        ['translate', 0, 1280],
        ['scale', 1, -1],
        ['translate', 720, 0],
        ['rotate', Math.PI / 2],
        ['drawImage', 0, 0, 1280, 720],
        ['restore'],
      ]);

      // Flush createImageBitmap microtask so first frame posts to worker
      await Promise.resolve();
      await Promise.resolve();
      expect(worker.posted).toHaveLength(1);
      expect(worker.posted[0].data.dither.seed).toBe(25);
      // Original params object must not be mutated
      expect(baseParams.dither.seed).toBe(1);

      // Advance multiple ticks while worker is busy -> must skip drawing completely
      frameOps.length = 0;
      vi.advanceTimersByTime(300);
      expect(frameOps).toHaveLength(0);
      expect(worker.posted).toHaveLength(1);

      // Worker finishes -> next tick draws and posts with new randomized seed
      worker.emitMessage({
        gen: worker.posted[0].data.gen,
        width: worker.posted[0].data.outWidth,
        height: worker.posted[0].data.outHeight,
        pixels: makePixelBuffer(worker.posted[0].data.outWidth, worker.posted[0].data.outHeight),
      });

      vi.advanceTimersByTime(70);
      await Promise.resolve();
      await Promise.resolve();
      expect(frameOps.length).toBeGreaterThan(0);
      expect(worker.posted).toHaveLength(2);
      expect(worker.posted[1].data.dither.seed).toBe(75);
      expect(randomSpy).toHaveBeenCalledTimes(2);

      // Stop camera loop -> zeroes frameCanvas, detaches video, halts timer
      engine.stopCameraLoop();
      expect(frameCanvas.width).toBe(0);
      expect(frameCanvas.height).toBe(0);
      expect(createdVideos[0].srcObject).toBeNull();

      frameOps.length = 0;
      vi.advanceTimersByTime(500);
      expect(frameOps).toHaveLength(0);

      engine.destroy();
      expect(worker.terminated).toBe(true);
    });

    it('skips camera loop drawing while frozen and handles portrait video without rotation', async () => {
      vi.useFakeTimers();

      const frameOps = [];
      const createdFrameCanvases = [];
      const origCreateElement = document.createElement.bind(document);

      vi.spyOn(document, 'createElement').mockImplementation((tagName, options) => {
        const el = origCreateElement(tagName, options);
        if (tagName === 'video') {
          Object.defineProperty(el, 'readyState', { configurable: true, get: () => 2 });
          Object.defineProperty(el, 'videoWidth', { configurable: true, get: () => 720 });
          Object.defineProperty(el, 'videoHeight', { configurable: true, get: () => 1280 });
        } else if (tagName === 'canvas') {
          const ctx = createMock2DContext(frameOps);
          canvasContexts.set(el, ctx);
          createdFrameCanvases.push(el);
        }
        return el;
      });

      mediaSession.mode = 'camera';
      mediaSession.targetFps = 15;
      mediaSession.freezePreview(200);

      const engine = new DitherEngine();
      const worker = MockWorker.instances[0];
      const fakeStream = { id: 'portrait-stream', getTracks: () => [], getVideoTracks: () => [] };

      engine.startCameraLoop(fakeStream, () => true, () => makeParams());

      // While frozen, zero drawing occurs
      vi.advanceTimersByTime(150);
      expect(frameOps).toHaveLength(0);
      expect(worker.posted).toHaveLength(0);

      // Once freeze expires, portrait video draws with mirrorX only and NO rotation
      vi.advanceTimersByTime(100);
      await Promise.resolve();
      await Promise.resolve();

      expect(createdFrameCanvases[0].width).toBe(720);
      expect(createdFrameCanvases[0].height).toBe(1280);
      expect(frameOps).toEqual([
        ['save'],
        ['translate', 720, 0],
        ['scale', -1, 1],
        ['drawImage', 0, 0, 720, 1280],
        ['restore'],
      ]);
      expect(worker.posted).toHaveLength(1);

      engine.destroy();
    });
  });
});
