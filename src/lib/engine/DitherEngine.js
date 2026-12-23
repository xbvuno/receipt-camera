import { computeResizePlan } from '../state/settings.svelte.js';
import { mediaSession } from '../state/mediaSession.svelte.js';

/**
 * Pure-JS disposable engine that drives the WASM dithering Web Worker with:
 * - Single-in-flight + latest-pending frame coalescing (zero backlog)
 * - Mode generation counter so stale frames from a previous mode never paint
 * - Synchronous <video> registration with mediaSession's hardware registry
 * - Shutter freeze window respect and landscape->portrait 90deg auto-rotation
 */
export class DitherEngine {
  #worker = null;
  #canvas = null;
  #canvasCtx = null;
  #busy = false;
  #pending = false;
  #modeGen = 0;
  #sourceSeq = 0;
  #cachedBaseKey = null;
  #latestSource = null;
  #latestParams = null;
  #cameraLoop = null;
  #destroyed = false;

  constructor() {
    this.#worker = new Worker(
      new URL('../../workers/ditherWorker.js', import.meta.url),
      { type: 'module' }
    );

    this.#worker.onmessage = (event) => this.#handleWorkerMessage(event);
    this.#worker.onerror = () => {
      this.#cachedBaseKey = null;
      this.#busy = false;
      if (!this.#destroyed && this.#pending) {
        this.#pending = false;
        this.#dispatch();
      }
    };
  }

  attachCanvas(canvas) {
    this.#canvas = canvas || null;
    this.#canvasCtx = canvas ? canvas.getContext('2d') : null;
  }

  invalidate() {
    this.#modeGen += 1;
    this.#sourceSeq += 1;
    this.#cachedBaseKey = null;
    this.#latestSource = null;
    this.#pending = false;
    return this.#modeGen;
  }

  renderSource(source, params) {
    if (this.#destroyed) return;
    if (source !== undefined) {
      if (this.#latestSource !== null && source !== this.#latestSource) {
        this.#modeGen += 1;
      }
      if (source !== this.#latestSource || source instanceof HTMLCanvasElement) {
        this.#sourceSeq += 1;
        this.#cachedBaseKey = null;
      }
      this.#latestSource = source;
    }
    if (params !== undefined) {
      this.#latestParams = params;
    }
    this.#dispatch();
  }

  startCameraLoop(stream, getMirrored, getParams) {
    this.stopCameraLoop();
    if (this.#destroyed || !stream) return;

    let stopped = false;
    let timerId = null;

    const video = document.createElement('video');
    video.setAttribute('playsinline', 'true');
    video.setAttribute('muted', 'true');
    video.setAttribute('autoplay', 'true');
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.srcObject = stream;

    // Register with mediaSession hardware registry so stop() detaches video BEFORE track stop
    const unregisterVideo = mediaSession.registerVideo(video);

    const frameCanvas = document.createElement('canvas');
    const frameCtx = frameCanvas.getContext('2d');

    const drawVideoFrame = () => {
      if (!frameCtx || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return false;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const rotateLandscape = vw > vh;
      const targetW = rotateLandscape ? vh : vw;
      const targetH = rotateLandscape ? vw : vh;

      if (frameCanvas.width !== targetW || frameCanvas.height !== targetH) {
        frameCanvas.width = targetW;
        frameCanvas.height = targetH;
      }

      const mirrorCfg = getMirrored?.();
      const mirrorX =
        typeof mirrorCfg === 'object' && mirrorCfg !== null
          ? Boolean(mirrorCfg.x)
          : Boolean(mirrorCfg);
      const mirrorY =
        typeof mirrorCfg === 'object' && mirrorCfg !== null
          ? Boolean(mirrorCfg.y)
          : false;

      frameCtx.save();
      if (mirrorX) {
        frameCtx.translate(targetW, 0);
        frameCtx.scale(-1, 1);
      }
      if (mirrorY) {
        frameCtx.translate(0, targetH);
        frameCtx.scale(1, -1);
      }
      if (rotateLandscape) {
        frameCtx.translate(targetW, 0);
        frameCtx.rotate(Math.PI / 2);
      }
      frameCtx.drawImage(video, 0, 0, vw, vh);
      frameCtx.restore();
      return true;
    };

    const tick = () => {
      if (stopped || this.#destroyed || !mediaSession.isCameraMode) return;

      const isFrozen = performance.now() < mediaSession.freezeUntil;
      if (!isFrozen && !this.#busy && drawVideoFrame()) {
        const params = getParams?.();
        const frameParams =
          params?.dither?.method === 'random'
            ? {
                ...params,
                dither: {
                  ...params.dither,
                  seed: Math.random() * 100,
                },
              }
            : params;
        this.renderSource(frameCanvas, frameParams);
      }

      const fps = mediaSession.targetFps || 15;
      const delay = Math.max(33, Math.round(1000 / fps));
      timerId = window.setTimeout(tick, delay);
    };

    this.#cameraLoop = {
      stop: () => {
        stopped = true;
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        frameCanvas.width = 0;
        frameCanvas.height = 0;
        unregisterVideo();
      },
    };

    video.play().catch(() => {});
    tick();
  }

  stopCameraLoop() {
    if (this.#cameraLoop) {
      this.#cameraLoop.stop();
      this.#cameraLoop = null;
    }
    this.invalidate();
  }

  destroy() {
    this.#destroyed = true;
    this.stopCameraLoop();
    if (this.#worker) {
      this.#worker.terminate();
      this.#worker = null;
    }
    this.#canvas = null;
    this.#canvasCtx = null;
    this.#latestSource = null;
    this.#latestParams = null;
    this.#busy = false;
    this.#pending = false;
  }

  async #dispatch() {
    const worker = this.#worker;
    const src = this.#latestSource;
    const params = this.#latestParams;
    if (this.#destroyed || !worker || !src || !params) return;

    if (this.#busy) {
      this.#pending = true;
      return;
    }

    const srcW = src.width;
    const srcH = src.height;
    if (!srcW || !srcH) return;

    this.#busy = true;
    this.#pending = false;

    const gen = this.#modeGen;
    const { ratio, width, scale, adjustments, dither } = params;
    const plan = computeResizePlan(srcW, srcH, ratio, width, scale);
    const isStaticImage = !(src instanceof HTMLCanvasElement);
    const baseKey = isStaticImage
      ? `${this.#sourceSeq}:${plan.crop.sx},${plan.crop.sy},${plan.crop.sw},${plan.crop.sh}:${plan.ditherWidth}x${plan.ditherHeight}`
      : null;

    // Fast path: static image with unchanged crop/resize — reuse worker's cached base pixels
    // (zero createImageBitmap clone on main thread, zero drawImage/scale in worker)
    if (isStaticImage && baseKey === this.#cachedBaseKey) {
      try {
        worker.postMessage({
          gen,
          reuseBase: true,
          baseKey,
          ditherWidth: plan.ditherWidth,
          ditherHeight: plan.ditherHeight,
          outWidth: plan.outWidth,
          outHeight: plan.outHeight,
          pixelScale: plan.pixelScale,
          adjustments,
          dither,
        });
      } catch {
        this.#cachedBaseKey = null;
        this.#busy = false;
        if (!this.#destroyed && this.#pending) {
          this.#pending = false;
          this.#dispatch();
        }
      }
      return;
    }

    let transferableBitmap = null;
    try {
      transferableBitmap = await createImageBitmap(src);

      if (this.#destroyed || gen !== this.#modeGen) {
        try {
          transferableBitmap.close();
        } catch {
          // ignore
        }
        transferableBitmap = null;
        this.#busy = false;
        if (!this.#destroyed && this.#pending) {
          this.#pending = false;
          this.#dispatch();
        }
        return;
      }

      this.#cachedBaseKey = isStaticImage ? baseKey : null;

      worker.postMessage(
        {
          gen,
          source: transferableBitmap,
          reuseBase: false,
          cacheBase: isStaticImage,
          baseKey,
          crop: plan.crop,
          ditherWidth: plan.ditherWidth,
          ditherHeight: plan.ditherHeight,
          outWidth: plan.outWidth,
          outHeight: plan.outHeight,
          pixelScale: plan.pixelScale,
          adjustments,
          dither,
        },
        [transferableBitmap]
      );
      transferableBitmap = null;
    } catch {
      if (transferableBitmap) {
        try {
          transferableBitmap.close();
        } catch {
          // ignore
        }
      }
      this.#cachedBaseKey = null;
      this.#busy = false;
      if (!this.#destroyed && this.#pending) {
        this.#pending = false;
        this.#dispatch();
      }
    }
  }

  #handleWorkerMessage(event) {
    const { pixels, width: outW, height: outH, gen, error, cacheMiss } = event.data;
    this.#busy = false;

    if (this.#destroyed) return;

    // Discard stale frames from a previous mode generation
    if (gen !== this.#modeGen) {
      if (this.#pending) {
        this.#pending = false;
        this.#dispatch();
      }
      return;
    }

    if (cacheMiss) {
      this.#cachedBaseKey = null;
      this.#pending = false;
      this.#dispatch();
      return;
    }

    if (error) {
      this.#cachedBaseKey = null;
    }

    const isLiveCameraFrame =
      mediaSession.isCameraMode && this.#latestSource instanceof HTMLCanvasElement;
    if (!error && pixels && this.#canvas) {
      if (!isLiveCameraFrame || performance.now() >= mediaSession.freezeUntil) {
        const canvas = this.#canvas;
        if (canvas.width !== outW || canvas.height !== outH) {
          canvas.width = outW;
          canvas.height = outH;
        }
        const ctx = this.#canvasCtx || (this.#canvasCtx = canvas.getContext('2d'));
        if (ctx) {
          ctx.imageSmoothingEnabled = false;
          const imgData = new ImageData(new Uint8ClampedArray(pixels), outW, outH);
          ctx.putImageData(imgData, 0, 0);
          mediaSession.setFrameReady(true);
        }
      }
    }

    if (this.#pending) {
      this.#pending = false;
      this.#dispatch();
    }
  }
}
