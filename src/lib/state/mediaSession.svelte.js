/**
 * Explicit Finite State Machine + Disposable Hardware Controller
 * coordinating mutually-exclusive 'camera' and 'import' media modes,
 * with full dynamic discovery & control of mobile MediaTrackCapabilities.
 */

export const CAMERA_FPS_OPTIONS = [10, 15, 24, 30];

export const RANGE_CAPABILITY_KEYS = [
  'zoom',
  'focusDistance',
  'exposureCompensation',
  'exposureTime',
  'iso',
  'brightness',
  'contrast',
  'sharpness',
  'saturation',
];

export const ENUM_CAPABILITY_KEYS = [
  'focusMode',
  'exposureMode',
];

export function normalizeRangeCap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.min === null || raw.max === null) return null;
  const min = Number(raw.min);
  const max = Number(raw.max);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;

  const span = max - min;
  let step = raw.step === null || raw.step === undefined ? NaN : Number(raw.step);
  if (!Number.isFinite(step) || step <= 0) {
    step = span >= 100 ? 1 : span >= 10 ? 0.1 : Math.min(0.02, span);
  } else if (!Number.isInteger(step) && step < 0.02) {
    step = Math.min(0.02, span);
  }
  return { min, max, step };
}

export function extractTrackCapabilities(vTrack) {
  let caps = null;
  if (vTrack && typeof vTrack.getCapabilities === 'function') {
    try {
      caps = vTrack.getCapabilities();
    } catch {
      caps = null;
    }
  }

  let settings = {};
  if (vTrack && typeof vTrack.getSettings === 'function') {
    try {
      settings = vTrack.getSettings() || {};
    } catch {
      settings = {};
    }
  }

  const normalized = {};
  const controls = {};
  const defaults = {};

  if (caps) {
    for (const key of RANGE_CAPABILITY_KEYS) {
      const range = normalizeRangeCap(caps[key]);
      if (range) {
        normalized[key] = range;
        const rawCur = settings[key];
        const current =
          typeof rawCur === 'number' || (typeof rawCur === 'string' && rawCur.trim() !== '')
            ? Number(rawCur)
            : NaN;
        const val = Number.isFinite(current)
          ? Math.min(range.max, Math.max(range.min, current))
          : range.min <= 0 && range.max >= 0
            ? 0
            : range.min;
        controls[key] = val;
        defaults[key] = val;
      }
    }

    for (const key of ENUM_CAPABILITY_KEYS) {
      const list = caps[key];
      if (Array.isArray(list) && list.length > 0) {
        const filtered = list.filter((v) => typeof v === 'string' && v.length > 0);
        if (filtered.length > 0) {
          normalized[key] = filtered;
          const preferredDefault = filtered.includes('continuous')
            ? 'continuous'
            : filtered[0];
          const current = settings[key];
          controls[key] =
            typeof current === 'string' && filtered.includes(current)
              ? current
              : preferredDefault;
          defaults[key] = preferredDefault;
        }
      }
    }
  }

  return {
    actualFacing: settings.facingMode || null,
    activeDeviceId: settings.deviceId || '',
    torchSupported: Boolean(caps && 'torch' in caps && caps.torch),
    capabilities: normalized,
    controls,
    defaults,
  };
}

// ---------------------------------------------------------------------------
// Isolated Camera Hardware Registry (Vite HMR safe)
// ---------------------------------------------------------------------------

class CameraHardware {
  #registry;

  constructor() {
    this.#registry =
      typeof window !== 'undefined'
        ? (window.__RECEIPT_CAM_HW__ ||= { streams: new Set(), videos: new Set() })
        : { streams: new Set(), videos: new Set() };
  }

  #detachVideo(video) {
    try {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    } catch {
      // ignore
    }
  }

  registerVideo(video) {
    if (video) this.#registry.videos.add(video);
    return () => {
      if (!video) return;
      this.#detachVideo(video);
      this.#registry.videos.delete(video);
    };
  }

  trackStream(stream) {
    if (stream) this.#registry.streams.add(stream);
  }

  stopStream(stream) {
    if (!stream) return;
    try {
      stream.oninactive = null;
      for (const track of stream.getTracks()) {
        track.onended = null;
        track.enabled = false;
        track.stop();
      }
    } catch {
      // ignore
    }
    this.#registry.streams.delete(stream);
  }

  releaseAll(extraStream = null) {
    // 1. Detach all <video> elements FIRST so Chromium Android releases Camera2 immediately
    for (const video of this.#registry.videos) {
      this.#detachVideo(video);
    }
    this.#registry.videos.clear();

    // 2. Stop every track on every tracked MediaStream
    if (extraStream) this.#registry.streams.add(extraStream);
    for (const stream of [...this.#registry.streams]) {
      this.stopStream(stream);
    }
    this.#registry.streams.clear();
  }

  async acquire({ facingMode, deviceId }, isAborted) {
    const facingConstraints = {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 },
    };

    const attempts = deviceId
      ? [
          {
            deviceId: { exact: deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30, max: 30 },
          },
          facingConstraints,
          true,
        ]
      : [facingConstraints, true];

    let stream;
    let lastError;
    for (let i = 0; i < attempts.length; i++) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: attempts[i],
          audio: false,
        });
        break;
      } catch (err) {
        lastError = err;
        const name = err && typeof err === 'object' ? err.name : '';
        const canFallback =
          i < attempts.length - 1 &&
          !isAborted?.() &&
          (name === 'OverconstrainedError' ||
            name === 'NotFoundError' ||
            name === 'TypeError');
        if (!canFallback) {
          throw err;
        }
      }
    }

    if (!stream) {
      throw lastError;
    }

    const vTrack = stream.getVideoTracks()[0];
    const info = extractTrackCapabilities(vTrack);

    return {
      stream,
      actualFacing: info.actualFacing || facingMode,
      activeDeviceId: info.activeDeviceId,
      torchSupported: info.torchSupported,
      capabilities: info.capabilities,
      controls: info.controls,
      defaults: info.defaults,
    };
  }

  async applyConstraints(stream, constraintMap) {
    if (!stream) return false;
    const vTrack = stream.getVideoTracks()[0];
    if (
      !vTrack ||
      vTrack.readyState !== 'live' ||
      typeof vTrack.applyConstraints !== 'function'
    ) {
      return false;
    }
    try {
      await vTrack.applyConstraints({ advanced: [constraintMap] });
      return true;
    } catch {
      return false;
    }
  }

  readSettings(stream) {
    if (!stream) return null;
    const vTrack = stream.getVideoTracks()[0];
    if (!vTrack || typeof vTrack.getSettings !== 'function') return null;
    try {
      return vTrack.getSettings();
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// Image Decoding & Portrait Auto-Rotation
// ---------------------------------------------------------------------------

async function decodeFileToBitmap(file) {
  try {
    return await createImageBitmap(file);
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      return await createImageBitmap(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

const MAX_IMPORT_DIM = 2048;

async function normalizeImportedBitmap(bitmap) {
  const rotate = bitmap.width > bitmap.height;
  const rawW = rotate ? bitmap.height : bitmap.width;
  const rawH = rotate ? bitmap.width : bitmap.height;
  const longest = Math.max(rawW, rawH);
  const downscale = longest > MAX_IMPORT_DIM ? MAX_IMPORT_DIM / longest : 1;

  if (!rotate && downscale === 1) return bitmap;

  const targetW = Math.max(1, Math.round(rawW * downscale));
  const targetH = Math.max(1, Math.round(rawH * downscale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return bitmap;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (rotate) {
    ctx.translate(targetW, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(bitmap, 0, 0, targetH, targetW);
  } else {
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  }

  try {
    return await createImageBitmap(canvas);
  } finally {
    closeBitmap(bitmap);
  }
}

function closeBitmap(bitmap) {
  if (!bitmap) return;
  try {
    bitmap.close();
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// MediaSession FSM
// ---------------------------------------------------------------------------

class MediaSession {
  #hw = new CameraHardware();
  #cameraToken = 0;
  #importToken = 0;
  #constraintToken = 0;
  #pausedForPicker = false;
  #pausedForVisibility = false;
  #freezeUntil = 0;
  #constraintBusy = false;
  #pendingConstraints = null;
  #torchBusy = false;
  #torchTarget = false;
  #torchDesired = null;

  // 'camera' | 'import'
  mode = $state('camera');

  // Camera hardware state
  cameraStatus = $state('idle'); // 'idle' | 'starting' | 'active' | 'error'
  cameraStream = $state.raw(null);
  facingMode = $state('environment');
  mirrorOverride = $state(null); // null = auto (front mirrored), boolean = manual
  mirrorY = $state(false);
  targetFps = $state(15);
  torchSupported = $state(false);
  torchOn = $state(false);
  frameReady = $state(false);
  cameraError = $state('');

  // Dynamic WebRTC track capabilities
  activeDeviceId = $state('');
  capabilities = $state.raw({});
  cameraControls = $state({});
  cameraControlDefaults = $state.raw({});

  // Import state
  importBitmap = $state.raw(null);
  importLoading = $state(false);
  importError = $state('');

  #mirrored = $derived(
    this.mirrorOverride !== null ? this.mirrorOverride : this.facingMode === 'user'
  );
  #isCameraMode = $derived(this.mode === 'camera');
  #isImportMode = $derived(this.mode === 'import');
  #hasActiveMedia = $derived(
    this.mode === 'import'
      ? Boolean(this.importBitmap)
      : this.cameraStatus === 'active'
  );
  #canSnap = $derived(this.#hasActiveMedia && this.frameReady);

  #isCameraControlsModified = $derived.by(() => {
    if (
      this.torchOn ||
      this.targetFps !== 15 ||
      this.mirrorOverride !== null ||
      this.mirrorY
    ) {
      return true;
    }
    const caps = this.capabilities;
    const defaults = this.cameraControlDefaults;
    const current = this.cameraControls;
    const expManual = !Array.isArray(caps.exposureMode) || current.exposureMode === 'manual';
    const focusManual = !Array.isArray(caps.focusMode) || current.focusMode === 'manual';

    for (const key of Object.keys(defaults)) {
      if ((key === 'iso' || key === 'exposureTime') && !expManual) continue;
      if (key === 'focusDistance' && !focusManual) continue;

      const defVal = defaults[key];
      const curVal = current[key];
      if (typeof defVal === 'number' && typeof curVal === 'number') {
        if (Math.abs(curVal - defVal) > 1e-4) return true;
      } else if (curVal !== defVal) {
        return true;
      }
    }
    return false;
  });

  get mirrored() {
    return this.#mirrored;
  }

  get isCameraMode() {
    return this.#isCameraMode;
  }

  get isImportMode() {
    return this.#isImportMode;
  }

  get hasActiveMedia() {
    return this.#hasActiveMedia;
  }

  get canSnap() {
    return this.#canSnap;
  }

  get isCameraControlsModified() {
    return this.#isCameraControlsModified;
  }

  get freezeUntil() {
    return this.#freezeUntil;
  }

  registerVideo(video) {
    return this.#hw.registerVideo(video);
  }

  setFrameReady(ready) {
    const next = Boolean(ready);
    if (this.frameReady !== next) {
      this.frameReady = next;
    }
  }

  freezePreview(ms = 500) {
    this.#freezeUntil = performance.now() + ms;
  }

  setTargetFps(fps) {
    const parsed = Math.round(Number(fps));
    if (CAMERA_FPS_OPTIONS.includes(parsed)) {
      this.targetFps = parsed;
    }
  }

  toggleMirrored() {
    this.setMirrored(!this.#mirrored);
  }

  setMirrored(next) {
    const natural = this.facingMode === 'user';
    const boolVal = Boolean(next);
    this.mirrorOverride = boolVal === natural ? null : boolVal;
  }

  toggleMirrorY() {
    this.mirrorY = !this.mirrorY;
  }

  isCameraControlModified(key) {
    if (key === 'fps') return this.targetFps !== 15;
    if (key === 'lens') return this.mirrorOverride !== null || this.mirrorY;
    if (key === 'focus') {
      const hasModes = Array.isArray(this.capabilities.focusMode);
      const modeModified = hasModes ? this.isCameraControlModified('focusMode') : false;
      const distRelevant =
        !hasModes ||
        this.cameraControls.focusMode === 'manual' ||
        this.cameraControlDefaults.focusMode === 'manual';
      const distModified = distRelevant
        ? this.isCameraControlModified('focusDistance')
        : false;
      return modeModified || distModified;
    }
    if (key === 'exposure') {
      const hasModes = Array.isArray(this.capabilities.exposureMode);
      const modeModified = hasModes ? this.isCameraControlModified('exposureMode') : false;
      const manualRelevant =
        !hasModes ||
        this.cameraControls.exposureMode === 'manual' ||
        this.cameraControlDefaults.exposureMode === 'manual';
      const manualModified = manualRelevant
        ? this.isCameraControlModified('iso') ||
          this.isCameraControlModified('exposureTime')
        : false;
      return modeModified || manualModified;
    }

    const defaults = this.cameraControlDefaults;
    if (!(key in defaults)) return false;
    const defVal = defaults[key];
    const curVal = this.cameraControls[key];
    if (typeof defVal === 'number' && typeof curVal === 'number') {
      return Math.abs(curVal - defVal) > 1e-4;
    }
    return curVal !== defVal;
  }

  async resetCameraControl(key) {
    if (key === 'fps') {
      this.targetFps = 15;
      return;
    }
    if (key === 'lens') {
      this.mirrorOverride = null;
      this.mirrorY = false;
      return;
    }
    if (key === 'focus') {
      const keys = [];
      const hasModes = Array.isArray(this.capabilities.focusMode);
      if (hasModes) {
        keys.push('focusMode');
      }
      if (!hasModes || this.cameraControlDefaults.focusMode === 'manual') {
        keys.push('focusDistance');
      }
      await this.#resetCapabilityKeys(keys);
      return;
    }
    if (key === 'exposure') {
      const keys = [];
      const hasModes = Array.isArray(this.capabilities.exposureMode);
      if (hasModes) {
        keys.push('exposureMode');
      }
      if (!hasModes || this.cameraControlDefaults.exposureMode === 'manual') {
        keys.push('iso', 'exposureTime');
      }
      await this.#resetCapabilityKeys(keys);
      return;
    }
    const defaults = this.cameraControlDefaults;
    if (key in defaults) {
      await this.applyCameraConstraint(key, defaults[key]);
    }
  }

  #syncControlsFromTrack(stream, fallbackControls = null) {
    if (this.mode !== 'camera' || this.cameraStream !== stream) return;
    const liveSettings = this.#hw.readSettings(stream);
    if (!liveSettings) {
      if (fallbackControls) {
        this.cameraControls = { ...fallbackControls };
      }
      return;
    }

    const caps = this.capabilities;
    const base = fallbackControls ? { ...fallbackControls } : { ...this.cameraControls };
    let changed = Boolean(fallbackControls);

    for (const key of Object.keys(caps)) {
      const cap = caps[key];
      const liveVal = liveSettings[key];
      if (liveVal === undefined) continue;

      if (Array.isArray(cap)) {
        if (typeof liveVal === 'string' && cap.includes(liveVal) && base[key] !== liveVal) {
          base[key] = liveVal;
          changed = true;
        }
      } else if (cap && typeof cap === 'object') {
        const num = Number(liveVal);
        if (Number.isFinite(num)) {
          const clamped = Math.min(cap.max, Math.max(cap.min, num));
          if (base[key] !== clamped) {
            base[key] = clamped;
            changed = true;
          }
        }
      }
    }

    if (changed) {
      this.cameraControls = base;
    }
  }

  async #drainConstraintQueue(stream) {
    if (this.#constraintBusy) return;
    this.#constraintBusy = true;
    const queueToken = this.#constraintToken;

    try {
      while (
        this.#pendingConstraints &&
        queueToken === this.#constraintToken &&
        this.mode === 'camera' &&
        this.cameraStream === stream
      ) {
        const batch = this.#pendingConstraints;
        this.#pendingConstraints = null;

        const { map, rollback } = batch;
        // Split mode changes before dependent numeric params (Android Camera2 two-step rule)
        const modeStep = {};
        const valueStep = {};
        for (const [k, v] of Object.entries(map)) {
          if (k === 'focusMode' || k === 'exposureMode') {
            modeStep[k] = v;
          } else {
            valueStep[k] = v;
          }
        }

        let ok = true;
        if (Object.keys(modeStep).length > 0) {
          ok = await this.#hw.applyConstraints(stream, modeStep);
        }
        if (
          ok &&
          Object.keys(valueStep).length > 0 &&
          queueToken === this.#constraintToken &&
          this.mode === 'camera' &&
          this.cameraStream === stream
        ) {
          ok = await this.#hw.applyConstraints(stream, valueStep);
        }

        if (
          queueToken !== this.#constraintToken ||
          this.mode !== 'camera' ||
          this.cameraStream !== stream
        ) {
          break;
        }

        if (!this.#pendingConstraints) {
          this.#syncControlsFromTrack(stream, ok ? null : rollback);
        }
      }
    } finally {
      if (queueToken === this.#constraintToken) {
        this.#constraintBusy = false;
        if (
          this.#pendingConstraints &&
          this.mode === 'camera' &&
          this.cameraStream === stream
        ) {
          this.#drainConstraintQueue(stream);
        }
      }
    }
  }

  async #resetCapabilityKeys(keys) {
    const stream = this.cameraStream;
    if (this.mode !== 'camera' || !stream) return;
    const defaults = this.cameraControlDefaults;
    const payload = {};
    for (const k of keys) {
      if (k in defaults) {
        payload[k] = defaults[k];
      }
    }
    if (Object.keys(payload).length === 0) return;

    const rollback = this.#pendingConstraints?.rollback || { ...this.cameraControls };
    this.cameraControls = { ...this.cameraControls, ...payload };
    this.#pendingConstraints = {
      map: { ...(this.#pendingConstraints?.map || {}), ...payload },
      rollback,
    };
    await this.#drainConstraintQueue(stream);
  }

  #clearImport() {
    this.#importToken += 1;
    const prev = this.importBitmap;
    this.importBitmap = null;
    this.importLoading = false;
    this.importError = '';
    if (prev) {
      queueMicrotask(() => closeBitmap(prev));
    }
  }

  #stopCameraHardware() {
    this.#cameraToken += 1;
    this.#constraintToken += 1;
    this.#constraintBusy = false;
    this.#pendingConstraints = null;
    this.#torchBusy = false;
    this.#torchTarget = false;
    this.#torchDesired = null;
    this.#hw.releaseAll(this.cameraStream);
    this.cameraStatus = 'idle';
    this.cameraStream = null;
    this.cameraError = '';
    this.torchSupported = false;
    this.torchOn = false;
    this.frameReady = false;
    this.capabilities = {};
    this.cameraControls = {};
    this.cameraControlDefaults = {};
  }

  async #startCamera(options = {}) {
    const desiredFacing = options.facingMode || this.facingMode || 'environment';
    const desiredDeviceId = options.deviceId || '';
    const token = ++this.#cameraToken;
    this.#constraintToken += 1;
    this.#constraintBusy = false;
    this.#pendingConstraints = null;
    this.#torchBusy = false;
    this.#torchTarget = false;
    this.#torchDesired = null;

    this.#hw.releaseAll(this.cameraStream);

    this.cameraStatus = 'starting';
    this.cameraStream = null;
    this.cameraError = '';
    if (options.resetMirror || desiredFacing !== this.facingMode) {
      this.mirrorOverride = null;
    }
    this.facingMode = desiredFacing;
    this.frameReady = false;
    this.torchSupported = false;
    this.torchOn = false;
    this.capabilities = {};
    this.cameraControls = {};
    this.cameraControlDefaults = {};

    if (!navigator?.mediaDevices?.getUserMedia) {
      if (token === this.#cameraToken && this.mode === 'camera') {
        this.cameraStatus = 'error';
        this.cameraError = 'CAMERA REQUIRES HTTPS OR LOCALHOST.';
      }
      return;
    }

    const isAborted = () => token !== this.#cameraToken || this.mode !== 'camera';

    try {
      const result = await this.#hw.acquire(
        { facingMode: desiredFacing, deviceId: desiredDeviceId },
        isAborted
      );

      if (isAborted()) {
        this.#hw.stopStream(result.stream);
        return;
      }

      this.#hw.trackStream(result.stream);

      const handleEnded = () => {
        if (this.cameraStream === result.stream) {
          this.#stopCameraHardware();
        }
      };
      for (const track of result.stream.getTracks()) {
        track.onended = handleEnded;
      }
      result.stream.oninactive = handleEnded;

      this.cameraStatus = 'active';
      this.cameraStream = result.stream;
      this.cameraError = '';
      this.facingMode = result.actualFacing;
      this.activeDeviceId = result.activeDeviceId;
      this.torchSupported = result.torchSupported;
      this.torchOn = false;
      this.capabilities = result.capabilities;
      this.cameraControls = { ...result.controls };
      this.cameraControlDefaults = { ...result.defaults };
      this.frameReady = false;
    } catch (err) {
      if (token === this.#cameraToken && this.mode === 'camera') {
        const msg = err instanceof Error ? err.message : 'CAMERA ACCESS DENIED';
        this.cameraStatus = 'error';
        this.cameraError = msg.toUpperCase();
        this.cameraStream = null;
        this.torchSupported = false;
        this.torchOn = false;
        this.frameReady = false;
      }
    }
  }

  async enterCamera(requestedFacingMode) {
    this.#pausedForPicker = false;
    this.#pausedForVisibility = false;
    this.#clearImport();
    this.mode = 'camera';
    await this.#startCamera({
      facingMode: requestedFacingMode,
      resetMirror: Boolean(requestedFacingMode && requestedFacingMode !== this.facingMode),
    });
  }

  pauseCameraForPicker() {
    if (this.mode === 'camera') {
      this.#pausedForPicker = true;
      this.#pausedForVisibility = false;
      this.#stopCameraHardware();
    }
  }

  resumeCameraIfCancelled() {
    if (!this.#pausedForPicker) return;
    this.#pausedForPicker = false;
    if (
      this.mode === 'camera' &&
      !this.#pausedForVisibility &&
      this.cameraStatus === 'idle'
    ) {
      this.#startCamera({ deviceId: this.activeDeviceId });
    }
  }

  pauseCameraForVisibility() {
    if (this.mode === 'camera' && !this.#pausedForPicker) {
      this.#pausedForVisibility = true;
      this.#stopCameraHardware();
    }
  }

  resumeCameraFromVisibility() {
    if (!this.#pausedForVisibility) return;
    this.#pausedForVisibility = false;
    if (
      this.mode === 'camera' &&
      !this.#pausedForPicker &&
      this.cameraStatus === 'idle'
    ) {
      this.#startCamera({ deviceId: this.activeDeviceId });
    }
  }

  async enterImport(file) {
    if (!file || (file.type && !file.type.startsWith('image/'))) {
      return false;
    }

    this.#pausedForPicker = false;
    this.#pausedForVisibility = false;

    const hadValidImport = this.mode === 'import' && Boolean(this.importBitmap);
    const prevFrameReady = hadValidImport ? this.frameReady : false;

    this.mode = 'import';
    this.#stopCameraHardware();
    if (hadValidImport) {
      this.frameReady = prevFrameReady;
    }

    const token = ++this.#importToken;
    this.importLoading = true;
    this.importError = '';

    try {
      const rawBitmap = await decodeFileToBitmap(file);
      if (token !== this.#importToken || this.mode !== 'import') {
        closeBitmap(rawBitmap);
        return false;
      }

      const bitmap = await normalizeImportedBitmap(rawBitmap);
      if (token !== this.#importToken || this.mode !== 'import') {
        closeBitmap(bitmap);
        return false;
      }

      const prev = this.importBitmap;
      this.frameReady = false;
      this.importBitmap = bitmap;
      this.importLoading = false;
      this.importError = '';
      if (prev && prev !== bitmap) {
        queueMicrotask(() => closeBitmap(prev));
      }
      return true;
    } catch (err) {
      if (token === this.#importToken && this.mode === 'import') {
        this.importLoading = false;
        this.importError =
          err instanceof Error ? err.message.toUpperCase() : 'FAILED TO LOAD IMAGE';
        if (this.importBitmap) {
          this.frameReady = prevFrameReady;
        }
      }
      return false;
    }
  }

  async flipCamera() {
    if (this.mode !== 'camera') return;
    const next = this.facingMode === 'environment' ? 'user' : 'environment';
    this.activeDeviceId = '';
    if (this.cameraStatus === 'active' || this.cameraStatus === 'starting') {
      await this.#startCamera({ facingMode: next, resetMirror: true });
    } else {
      this.mirrorOverride = null;
      this.facingMode = next;
    }
  }

  async toggleTorch() {
    const stream = this.cameraStream;
    if (this.mode !== 'camera' || !stream || !this.torchSupported) return;

    const base = this.#torchBusy ? this.#torchTarget : this.torchOn;
    const target = !base;
    this.#torchTarget = target;
    this.#torchDesired = target;

    if (this.#torchBusy) return;
    this.#torchBusy = true;
    const queueToken = this.#constraintToken;

    try {
      while (
        this.#torchDesired !== null &&
        queueToken === this.#constraintToken &&
        this.mode === 'camera' &&
        this.cameraStream === stream
      ) {
        const next = this.#torchDesired;
        this.#torchDesired = null;
        if (next === this.torchOn) continue;

        const ok = await this.#hw.applyConstraints(stream, { torch: next });
        if (
          ok &&
          queueToken === this.#constraintToken &&
          this.mode === 'camera' &&
          this.cameraStream === stream
        ) {
          this.torchOn = next;
        }
      }
    } finally {
      if (queueToken === this.#constraintToken) {
        this.#torchBusy = false;
        this.#torchDesired = null;
      }
    }
  }

  async applyCameraConstraint(key, value) {
    const stream = this.cameraStream;
    if (this.mode !== 'camera' || !stream) return;

    const caps = this.capabilities;
    const payload = { [key]: value };

    // Auto-switch related mode to 'manual' when adjusting a manual optical/exposure slider
    if (
      key === 'focusDistance' &&
      Array.isArray(caps.focusMode) &&
      caps.focusMode.includes('manual') &&
      this.cameraControls.focusMode !== 'manual'
    ) {
      payload.focusMode = 'manual';
    } else if (
      (key === 'exposureTime' || key === 'iso') &&
      Array.isArray(caps.exposureMode) &&
      caps.exposureMode.includes('manual') &&
      this.cameraControls.exposureMode !== 'manual'
    ) {
      payload.exposureMode = 'manual';
    }

    const rollback = this.#pendingConstraints?.rollback || { ...this.cameraControls };

    // Optimistic update for responsive slider UI
    this.cameraControls = { ...this.cameraControls, ...payload };
    this.#pendingConstraints = {
      map: { ...(this.#pendingConstraints?.map || {}), ...payload },
      rollback,
    };

    await this.#drainConstraintQueue(stream);
  }

  dispose() {
    this.#pausedForPicker = false;
    this.#pausedForVisibility = false;
    this.#stopCameraHardware();
    this.#clearImport();
  }
}

export const mediaSession = new MediaSession();
