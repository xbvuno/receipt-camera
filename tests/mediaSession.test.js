import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  normalizeRangeCap,
  extractTrackCapabilities,
  mediaSession,
  CAMERA_FPS_OPTIONS,
} from '../src/lib/state/mediaSession.svelte.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockTrack({
  capabilities = {},
  settings = {},
  readyState = 'live',
  applyConstraintsImpl,
  getCapabilitiesThrows = false,
  getSettingsThrows = false,
  onStop,
} = {}) {
  let currentSettings = { ...settings };
  const track = {
    kind: 'video',
    enabled: true,
    readyState,
    onended: null,
    getCapabilities: vi.fn(() => {
      if (getCapabilitiesThrows) throw new Error('getCapabilities failed');
      return capabilities;
    }),
    getSettings: vi.fn(() => {
      if (getSettingsThrows) throw new Error('getSettings failed');
      return currentSettings ? { ...currentSettings } : currentSettings;
    }),
    applyConstraints: vi.fn(async (constraints) => {
      if (applyConstraintsImpl) {
        return await applyConstraintsImpl(constraints, (patch) => {
          currentSettings = patch === null ? null : { ...(currentSettings || {}), ...patch };
        });
      }
      const adv = constraints?.advanced?.[0];
      if (adv && currentSettings) {
        currentSettings = { ...currentSettings, ...adv };
      }
    }),
    stop: vi.fn(() => {
      track.readyState = 'ended';
      onStop?.();
    }),
    setLiveSettings(next) {
      currentSettings = next === null ? null : { ...next };
    },
  };
  return track;
}

function createMockStream(trackOrOpts = {}) {
  const track =
    typeof trackOrOpts?.getCapabilities === 'function'
      ? trackOrOpts
      : createMockTrack(trackOrOpts);
  const stream = {
    id: `stream-${Math.random().toString(36).slice(2)}`,
    oninactive: null,
    getTracks: vi.fn(() => [track]),
    getVideoTracks: vi.fn(() => [track]),
    track,
  };
  return stream;
}

function createMockBitmap(width = 600, height = 800) {
  return {
    width,
    height,
    close: vi.fn(),
  };
}

function mockGetUserMedia(impl) {
  const fn = vi.fn(impl);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    writable: true,
    value: { getUserMedia: fn },
  });
  return fn;
}

function resetMediaSession() {
  mediaSession.dispose();
  mediaSession.mode = 'camera';
  mediaSession.facingMode = 'environment';
  mediaSession.mirrorOverride = null;
  mediaSession.mirrorY = false;
  mediaSession.targetFps = 15;
  mediaSession.activeDeviceId = '';
  mediaSession.cameraError = '';
  mediaSession.importError = '';
  mediaSession.frameReady = false;
}

describe('normalizeRangeCap', () => {
  it('returns null for invalid, null-bounded, non-finite, or non-increasing ranges', () => {
    expect(normalizeRangeCap(null)).toBeNull();
    expect(normalizeRangeCap(undefined)).toBeNull();
    expect(normalizeRangeCap('1..10')).toBeNull();
    expect(normalizeRangeCap(42)).toBeNull();
    expect(normalizeRangeCap({ min: null, max: 10, step: 1 })).toBeNull();
    expect(normalizeRangeCap({ min: 0, max: null, step: 1 })).toBeNull();
    expect(normalizeRangeCap({ min: NaN, max: 10 })).toBeNull();
    expect(normalizeRangeCap({ min: 0, max: Infinity })).toBeNull();
    expect(normalizeRangeCap({ min: 5, max: 5, step: 1 })).toBeNull();
    expect(normalizeRangeCap({ min: 10, max: 2, step: 1 })).toBeNull();
  });

  it('derives sensible fallback steps when step is missing, null, zero, or negative', () => {
    expect(normalizeRangeCap({ min: 100, max: 1600 })).toEqual({
      min: 100,
      max: 1600,
      step: 1,
    });
    expect(normalizeRangeCap({ min: 0, max: 100, step: 0 })).toEqual({
      min: 0,
      max: 100,
      step: 1,
    });
    expect(normalizeRangeCap({ min: 0, max: 20, step: -0.5 })).toEqual({
      min: 0,
      max: 20,
      step: 0.1,
    });
    expect(normalizeRangeCap({ min: 1, max: 5, step: null })).toEqual({
      min: 1,
      max: 5,
      step: 0.02,
    });
    expect(normalizeRangeCap({ min: 0, max: 0.005, step: 0 })).toEqual({
      min: 0,
      max: 0.005,
      step: 0.005,
    });
  });

  it('floors tiny fractional steps to 0.02 while capping at span and preserving integer/larger steps', () => {
    expect(normalizeRangeCap({ min: 0, max: 4, step: 0.001 })).toEqual({
      min: 0,
      max: 4,
      step: 0.02,
    });
    expect(normalizeRangeCap({ min: 0, max: 0.01, step: 0.001 })).toEqual({
      min: 0,
      max: 0.01,
      step: 0.01,
    });
    expect(normalizeRangeCap({ min: 0, max: 10, step: 0.25 })).toEqual({
      min: 0,
      max: 10,
      step: 0.25,
    });
    expect(normalizeRangeCap({ min: 100, max: 3200, step: 50 })).toEqual({
      min: 100,
      max: 3200,
      step: 50,
    });
  });
});

describe('extractTrackCapabilities', () => {
  it('handles missing track or throwing getCapabilities/getSettings safely', () => {
    expect(extractTrackCapabilities(null)).toEqual({
      actualFacing: null,
      activeDeviceId: '',
      torchSupported: false,
      capabilities: {},
      controls: {},
      defaults: {},
    });

    const throwingTrack = createMockTrack({
      getCapabilitiesThrows: true,
      getSettingsThrows: true,
    });
    expect(extractTrackCapabilities(throwingTrack)).toEqual({
      actualFacing: null,
      activeDeviceId: '',
      torchSupported: false,
      capabilities: {},
      controls: {},
      defaults: {},
    });
  });

  it('normalizes range & enum capabilities, clamps settings, and prefers continuous defaults', () => {
    const track = createMockTrack({
      capabilities: {
        zoom: { min: 1, max: 8, step: 0.001 },
        exposureCompensation: { min: -2, max: 2, step: 0.1 },
        iso: { min: 100, max: 3200, step: 0 },
        brightness: { min: 5, max: 5, step: 1 }, // invalid, ignored
        focusMode: ['manual', 'single-shot', 'continuous'],
        exposureMode: ['manual', 'continuous'],
        torch: true,
      },
      settings: {
        facingMode: 'environment',
        deviceId: 'rear-wide-0',
        zoom: 12, // above max -> clamped to 8
        exposureCompensation: '   ', // blank string -> falls back to 0 since [-2, 2] spans 0
        // iso omitted -> falls back to range.min (100)
        focusMode: 'manual', // current valid setting kept in controls, default still prefers 'continuous'
        exposureMode: 'unknown-mode', // invalid setting -> falls back to preferredDefault ('continuous')
      },
    });

    const info = extractTrackCapabilities(track);
    expect(info.actualFacing).toBe('environment');
    expect(info.activeDeviceId).toBe('rear-wide-0');
    expect(info.torchSupported).toBe(true);

    expect(info.capabilities).toEqual({
      zoom: { min: 1, max: 8, step: 0.02 },
      exposureCompensation: { min: -2, max: 2, step: 0.1 },
      iso: { min: 100, max: 3200, step: 1 },
      focusMode: ['manual', 'single-shot', 'continuous'],
      exposureMode: ['manual', 'continuous'],
    });

    expect(info.controls).toEqual({
      zoom: 8,
      exposureCompensation: 0,
      iso: 100,
      focusMode: 'manual',
      exposureMode: 'continuous',
    });

    expect(info.defaults).toEqual({
      zoom: 8,
      exposureCompensation: 0,
      iso: 100,
      focusMode: 'continuous',
      exposureMode: 'continuous',
    });
  });

  it('falls back to first valid enum option when continuous is unavailable', () => {
    const track = createMockTrack({
      capabilities: {
        focusMode: ['', null, 'manual', 'single-shot'],
        torch: false,
      },
      settings: {},
    });

    const info = extractTrackCapabilities(track);
    expect(info.torchSupported).toBe(false);
    expect(info.capabilities.focusMode).toEqual(['manual', 'single-shot']);
    expect(info.controls.focusMode).toBe('manual');
    expect(info.defaults.focusMode).toBe('manual');
  });
});

describe('MediaSession FSM & CameraHardware', () => {
  let originalMediaDevices;
  let originalCreateImageBitmap;

  beforeEach(() => {
    originalMediaDevices = navigator.mediaDevices;
    originalCreateImageBitmap = globalThis.createImageBitmap;
    resetMediaSession();
  });

  afterEach(() => {
    resetMediaSession();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      writable: true,
      value: originalMediaDevices,
    });
    if (originalCreateImageBitmap === undefined) {
      delete globalThis.createImageBitmap;
    } else {
      globalThis.createImageBitmap = originalCreateImageBitmap;
    }
  });

  it('transitions camera <-> import and cleans up previous media resources', async () => {
    const stream1 = createMockStream({
      capabilities: { zoom: { min: 1, max: 4, step: 0.1 }, torch: true },
      settings: { facingMode: 'environment', deviceId: 'cam-1', zoom: 1 },
    });
    mockGetUserMedia(async () => stream1);

    await mediaSession.enterCamera('environment');
    expect(mediaSession.mode).toBe('camera');
    expect(mediaSession.isCameraMode).toBe(true);
    expect(mediaSession.cameraStatus).toBe('active');
    expect(mediaSession.cameraStream).toBe(stream1);
    expect(mediaSession.hasActiveMedia).toBe(true);
    expect(mediaSession.canSnap).toBe(false);

    mediaSession.setFrameReady(true);
    expect(mediaSession.canSnap).toBe(true);

    // Switch to import: stops camera hardware & loads portrait bitmap
    const portraitBmp = createMockBitmap(400, 800);
    globalThis.createImageBitmap = vi.fn(async () => portraitBmp);

    const ok = await mediaSession.enterImport({ name: 'receipt.png', type: 'image/png' });
    expect(ok).toBe(true);
    expect(stream1.track.stop).toHaveBeenCalledTimes(1);
    expect(mediaSession.mode).toBe('import');
    expect(mediaSession.isImportMode).toBe(true);
    expect(mediaSession.cameraStatus).toBe('idle');
    expect(mediaSession.cameraStream).toBeNull();
    expect(mediaSession.importBitmap).toBe(portraitBmp);
    expect(mediaSession.hasActiveMedia).toBe(true);
    expect(mediaSession.frameReady).toBe(false);

    // Switch back to camera: clears & closes import bitmap
    const stream2 = createMockStream({ settings: { facingMode: 'environment' } });
    mockGetUserMedia(async () => stream2);

    await mediaSession.enterCamera();
    await Promise.resolve(); // flush queueMicrotask bitmap close
    expect(mediaSession.mode).toBe('camera');
    expect(mediaSession.importBitmap).toBeNull();
    expect(portraitBmp.close).toHaveBeenCalledTimes(1);
    expect(mediaSession.cameraStream).toBe(stream2);
  });

  it('stops orphaned stream when a stale enterCamera resolves after a newer request', async () => {
    const first = deferred();
    const second = deferred();
    let call = 0;
    mockGetUserMedia(() => (++call === 1 ? first.promise : second.promise));

    const p1 = mediaSession.enterCamera('environment');
    const p2 = mediaSession.enterCamera('user');

    const stream2 = createMockStream({ settings: { facingMode: 'user' } });
    second.resolve(stream2);
    await p2;

    expect(mediaSession.cameraStatus).toBe('active');
    expect(mediaSession.cameraStream).toBe(stream2);
    expect(mediaSession.facingMode).toBe('user');

    // Now the stale first getUserMedia resolves -> must be immediately stopped
    const orphanStream = createMockStream({ settings: { facingMode: 'environment' } });
    first.resolve(orphanStream);
    await p1;

    expect(orphanStream.track.enabled).toBe(false);
    expect(orphanStream.track.stop).toHaveBeenCalledTimes(1);
    expect(mediaSession.cameraStream).toBe(stream2);
    expect(mediaSession.facingMode).toBe('user');
  });

  it('detaches registered <video> (pause, srcObject=null, load) strictly BEFORE track.stop()', async () => {
    const callOrder = [];
    const stream = createMockStream({
      settings: { facingMode: 'environment' },
      onStop: () => callOrder.push('track.stop'),
    });
    mockGetUserMedia(async () => stream);

    await mediaSession.enterCamera();

    let currentSrcObject = stream;
    const mockVideo = {
      pause: vi.fn(() => callOrder.push('video.pause')),
      removeAttribute: vi.fn((attr) => callOrder.push(`video.removeAttribute:${attr}`)),
      load: vi.fn(() => callOrder.push('video.load')),
    };
    Object.defineProperty(mockVideo, 'srcObject', {
      configurable: true,
      get: () => currentSrcObject,
      set: (val) => {
        currentSrcObject = val;
        callOrder.push(`video.srcObject=${val}`);
      },
    });

    mediaSession.registerVideo(mockVideo);
    mediaSession.pauseCameraForPicker();

    expect(callOrder).toEqual([
      'video.pause',
      'video.srcObject=null',
      'video.removeAttribute:src',
      'video.load',
      'track.stop',
    ]);
    expect(currentSrcObject).toBeNull();
  });

  it('preserves existing importBitmap and frameReady when a re-import fails', async () => {
    const goodBmp = createMockBitmap(500, 700);
    globalThis.createImageBitmap = vi.fn(async () => goodBmp);

    const firstOk = await mediaSession.enterImport({ name: 'good.jpg', type: 'image/jpeg' });
    expect(firstOk).toBe(true);
    mediaSession.setFrameReady(true);
    expect(mediaSession.importBitmap).toBe(goodBmp);
    expect(mediaSession.frameReady).toBe(true);
    expect(mediaSession.canSnap).toBe(true);

    // Force both createImageBitmap and Image fallback to fail
    globalThis.createImageBitmap = vi.fn(async () => {
      throw new Error('corrupt image');
    });
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origImage = globalThis.Image;
    URL.createObjectURL = vi.fn(() => 'blob:bad');
    URL.revokeObjectURL = vi.fn();
    globalThis.Image = class {
      set src(_v) {
        queueMicrotask(() => this.onerror?.(new Error('decode error')));
      }
    };

    try {
      const secondOk = await mediaSession.enterImport({ name: 'bad.jpg', type: 'image/jpeg' });
      expect(secondOk).toBe(false);
      expect(mediaSession.mode).toBe('import');
      expect(mediaSession.importBitmap).toBe(goodBmp);
      expect(goodBmp.close).not.toHaveBeenCalled();
      expect(mediaSession.frameReady).toBe(true);
      expect(mediaSession.canSnap).toBe(true);
      expect(mediaSession.importLoading).toBe(false);
      expect(mediaSession.importError).toBeTruthy();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      globalThis.Image = origImage;
    }
  });

  it('preserves mirrorOverride across pauseCameraForPicker/resumeCameraIfCancelled and visibility pause/resume', async () => {
    const gum = mockGetUserMedia(async () =>
      createMockStream({
        settings: { facingMode: 'environment', deviceId: 'cam-rear-99' },
      })
    );

    await mediaSession.enterCamera('environment');
    mediaSession.toggleMirrored(); // environment natural=false -> override=true
    mediaSession.toggleMirrorY();
    expect(mediaSession.mirrorOverride).toBe(true);
    expect(mediaSession.mirrored).toBe(true);
    expect(mediaSession.mirrorY).toBe(true);

    // Picker pause & cancel resume
    mediaSession.pauseCameraForPicker();
    expect(mediaSession.cameraStatus).toBe('idle');
    expect(mediaSession.cameraStream).toBeNull();
    expect(mediaSession.mirrorOverride).toBe(true);

    // Visibility pause while already paused for picker must not interfere
    mediaSession.pauseCameraForVisibility();
    mediaSession.resumeCameraFromVisibility();
    expect(mediaSession.cameraStatus).toBe('idle');

    mediaSession.resumeCameraIfCancelled();
    await vi.waitFor(() => expect(mediaSession.cameraStatus).toBe('active'));
    expect(mediaSession.mirrorOverride).toBe(true);
    expect(mediaSession.mirrored).toBe(true);
    expect(mediaSession.mirrorY).toBe(true);
    // Resume attempts exact previous deviceId first
    expect(gum.mock.calls.at(-1)[0].video.deviceId).toEqual({ exact: 'cam-rear-99' });

    // Visibility pause & resume
    mediaSession.pauseCameraForVisibility();
    expect(mediaSession.cameraStatus).toBe('idle');
    expect(mediaSession.mirrorOverride).toBe(true);

    mediaSession.resumeCameraFromVisibility();
    await vi.waitFor(() => expect(mediaSession.cameraStatus).toBe('active'));
    expect(mediaSession.mirrorOverride).toBe(true);
    expect(mediaSession.mirrored).toBe(true);
    expect(mediaSession.mirrorY).toBe(true);
  });

  it('ignores auto iso/exposureTime/focusDistance drift when AUTO and handles manual-only cameras', async () => {
    // 1. Camera with continuous AUTO modes
    const autoStream = createMockStream({
      capabilities: {
        zoom: { min: 1, max: 4, step: 0.1 },
        exposureMode: ['continuous', 'manual'],
        iso: { min: 100, max: 1600, step: 100 },
        exposureTime: { min: 10, max: 1000, step: 10 },
        focusMode: ['continuous', 'manual'],
        focusDistance: { min: 0, max: 10, step: 0.1 },
      },
      settings: {
        facingMode: 'environment',
        zoom: 1,
        exposureMode: 'continuous',
        iso: 200,
        exposureTime: 100,
        focusMode: 'continuous',
        focusDistance: 1.5,
      },
      applyConstraintsImpl: async (constraints, updateSettings) => {
        const adv = constraints.advanced[0];
        // Simulate hardware AE/AF drifting iso, exposureTime, focusDistance while zoom changes
        updateSettings({
          ...adv,
          iso: 900,
          exposureTime: 450,
          focusDistance: 6.2,
        });
      },
    });
    mockGetUserMedia(async () => autoStream);
    await mediaSession.enterCamera();

    await mediaSession.applyCameraConstraint('zoom', 2);
    expect(mediaSession.cameraControls.iso).toBe(900);
    expect(mediaSession.cameraControls.exposureTime).toBe(450);
    expect(mediaSession.cameraControls.focusDistance).toBe(6.2);

    // Auto drift must NOT mark exposure or focus as modified
    expect(mediaSession.isCameraControlModified('exposure')).toBe(false);
    expect(mediaSession.isCameraControlModified('focus')).toBe(false);
    expect(mediaSession.isCameraControlModified('zoom')).toBe(true);

    // Reset zoom back to default -> overall isCameraControlsModified must be false despite AE/AF drift
    await mediaSession.resetCameraControl('zoom');
    expect(mediaSession.isCameraControlsModified).toBe(false);

    // 2. Manual-only camera (no focusMode / exposureMode capability arrays)
    const manualOnlyStream = createMockStream({
      capabilities: {
        iso: { min: 100, max: 1600, step: 100 },
        exposureTime: { min: 10, max: 1000, step: 10 },
        focusDistance: { min: 0, max: 10, step: 0.1 },
      },
      settings: {
        facingMode: 'environment',
        iso: 200,
        exposureTime: 100,
        focusDistance: 1.5,
      },
    });
    mockGetUserMedia(async () => manualOnlyStream);
    await mediaSession.enterCamera();

    expect(mediaSession.isCameraControlsModified).toBe(false);

    await mediaSession.applyCameraConstraint('iso', 800);
    expect(mediaSession.isCameraControlModified('exposure')).toBe(true);
    expect(mediaSession.isCameraControlsModified).toBe(true);

    await mediaSession.applyCameraConstraint('focusDistance', 4.0);
    expect(mediaSession.isCameraControlModified('focus')).toBe(true);

    await mediaSession.resetCameraControl('exposure');
    expect(mediaSession.cameraControls.iso).toBe(200);
    expect(mediaSession.isCameraControlModified('exposure')).toBe(false);

    // 3. Manual-only enum capabilities (focusMode: ['manual'], exposureMode: ['manual'])
    const manualEnumStream = createMockStream({
      capabilities: {
        focusMode: ['manual'],
        focusDistance: { min: 0, max: 10, step: 0.1 },
        exposureMode: ['manual'],
        iso: { min: 100, max: 1600, step: 100 },
      },
      settings: {
        facingMode: 'environment',
        focusMode: 'manual',
        focusDistance: 2.0,
        exposureMode: 'manual',
        iso: 400,
      },
    });
    mockGetUserMedia(async () => manualEnumStream);
    await mediaSession.enterCamera();

    expect(mediaSession.isCameraControlModified('focus')).toBe(false);
    expect(mediaSession.isCameraControlModified('exposure')).toBe(false);

    await mediaSession.applyCameraConstraint('focusDistance', 5.0);
    await mediaSession.applyCameraConstraint('iso', 1000);
    expect(mediaSession.isCameraControlModified('focus')).toBe(true);
    expect(mediaSession.isCameraControlModified('exposure')).toBe(true);

    await mediaSession.resetCameraControl('focus');
    await mediaSession.resetCameraControl('exposure');
    expect(mediaSession.cameraControls.focusDistance).toBe(2.0);
    expect(mediaSession.cameraControls.iso).toBe(400);
    expect(mediaSession.isCameraControlsModified).toBe(false);
  });

  describe('serialized constraint queue', () => {
    it('coalesces rapid slider updates while an applyConstraints call is in-flight', async () => {
      const firstCall = deferred();
      const appliedPayloads = [];
      let callNum = 0;

      const stream = createMockStream({
        capabilities: { zoom: { min: 1, max: 10, step: 0.1 } },
        settings: { facingMode: 'environment', zoom: 1 },
        applyConstraintsImpl: async (constraints, updateSettings) => {
          const adv = constraints.advanced[0];
          appliedPayloads.push(adv);
          if (++callNum === 1) {
            await firstCall.promise;
          }
          updateSettings(adv);
        },
      });
      mockGetUserMedia(async () => stream);
      await mediaSession.enterCamera();

      const p1 = mediaSession.applyCameraConstraint('zoom', 2);
      const p2 = mediaSession.applyCameraConstraint('zoom', 3);
      const p3 = mediaSession.applyCameraConstraint('zoom', 4);
      const p4 = mediaSession.applyCameraConstraint('zoom', 5);

      // Optimistic state reflects latest immediately
      expect(mediaSession.cameraControls.zoom).toBe(5);
      expect(appliedPayloads).toEqual([{ zoom: 2 }]);

      firstCall.resolve();
      await Promise.all([p1, p2, p3, p4]);

      // Intermediate values 3 and 4 were coalesced into a single final call with 5
      expect(appliedPayloads).toEqual([{ zoom: 2 }, { zoom: 5 }]);
      expect(mediaSession.cameraControls.zoom).toBe(5);
    });

    it('enforces two-step mode-before-value ordering for focusDistance and iso/exposureTime', async () => {
      const appliedPayloads = [];
      const stream = createMockStream({
        capabilities: {
          focusMode: ['continuous', 'manual'],
          focusDistance: { min: 0, max: 10, step: 0.1 },
          exposureMode: ['continuous', 'manual'],
          iso: { min: 100, max: 1600, step: 100 },
        },
        settings: {
          facingMode: 'environment',
          focusMode: 'continuous',
          focusDistance: 1,
          exposureMode: 'continuous',
          iso: 200,
        },
        applyConstraintsImpl: async (constraints, updateSettings) => {
          const adv = constraints.advanced[0];
          appliedPayloads.push(adv);
          updateSettings(adv);
        },
      });
      mockGetUserMedia(async () => stream);
      await mediaSession.enterCamera();

      await mediaSession.applyCameraConstraint('focusDistance', 4.2);
      await mediaSession.applyCameraConstraint('iso', 800);

      expect(appliedPayloads).toEqual([
        { focusMode: 'manual' },
        { focusDistance: 4.2 },
        { exposureMode: 'manual' },
        { iso: 800 },
      ]);
      expect(mediaSession.cameraControls.focusMode).toBe('manual');
      expect(mediaSession.cameraControls.focusDistance).toBe(4.2);
      expect(mediaSession.cameraControls.exposureMode).toBe('manual');
      expect(mediaSession.cameraControls.iso).toBe(800);
    });

    it('isolates stream switches so a stale streamA promise never drops or corrupts streamB constraints', async () => {
      const streamADeferred = deferred();
      const streamA = createMockStream({
        capabilities: { zoom: { min: 1, max: 5, step: 0.1 } },
        settings: { facingMode: 'environment', zoom: 1 },
        applyConstraintsImpl: async () => {
          await streamADeferred.promise;
          throw new Error('streamA ended');
        },
      });

      const streamBPayloads = [];
      const streamB = createMockStream({
        capabilities: { zoom: { min: 1, max: 5, step: 0.1 } },
        settings: { facingMode: 'user', zoom: 1 },
        applyConstraintsImpl: async (constraints, updateSettings) => {
          const adv = constraints.advanced[0];
          streamBPayloads.push(adv);
          updateSettings(adv);
        },
      });

      let count = 0;
      mockGetUserMedia(async () => (++count === 1 ? streamA : streamB));

      await mediaSession.enterCamera('environment');
      const stalePromise = mediaSession.applyCameraConstraint('zoom', 4);

      // Switch to streamB while streamA's applyConstraints is still pending
      await mediaSession.flipCamera();
      expect(mediaSession.cameraStream).toBe(streamB);

      // Immediately apply a constraint on streamB
      await mediaSession.applyCameraConstraint('zoom', 2.5);
      expect(streamBPayloads).toEqual([{ zoom: 2.5 }]);
      expect(mediaSession.cameraControls.zoom).toBe(2.5);

      // Now settle the stale streamA constraint (rejecting!)
      streamADeferred.resolve();
      await stalePromise;

      // streamB state must be completely untouched and further constraints must still work
      expect(mediaSession.cameraControls.zoom).toBe(2.5);
      await mediaSession.applyCameraConstraint('zoom', 3.5);
      expect(streamBPayloads).toEqual([{ zoom: 2.5 }, { zoom: 3.5 }]);
      expect(mediaSession.cameraControls.zoom).toBe(3.5);
    });

    it('rolls back optimistic cameraControls when track.applyConstraints rejects', async () => {
      const stream = createMockStream({
        capabilities: { zoom: { min: 1, max: 5, step: 0.1 } },
        settings: { facingMode: 'environment', zoom: 1.5 },
        applyConstraintsImpl: async () => {
          throw new Error('NotSupportedError');
        },
      });
      // Also verify fallback rollback path when getSettings returns null
      stream.track.setLiveSettings(null);
      mockGetUserMedia(async () => stream);
      // Give initial settings during acquire, then null during apply failure
      let calls = 0;
      stream.track.getSettings = vi.fn(() =>
        ++calls === 1 ? { facingMode: 'environment', zoom: 1.5 } : null
      );

      await mediaSession.enterCamera();
      expect(mediaSession.cameraControls.zoom).toBe(1.5);

      await mediaSession.applyCameraConstraint('zoom', 4.5);
      expect(mediaSession.cameraControls.zoom).toBe(1.5);
    });
  });

  describe('toggleTorch rapid tap safety and mirror/lens reset', () => {
    it('handles rapid torch taps without redundant applyConstraints or stuck state', async () => {
      const firstTorch = deferred();
      const torchCalls = [];
      let callIdx = 0;

      const stream = createMockStream({
        capabilities: { torch: true },
        settings: { facingMode: 'environment' },
        applyConstraintsImpl: async (constraints) => {
          torchCalls.push(constraints.advanced[0].torch);
          if (++callIdx === 1) {
            await firstTorch.promise;
          }
        },
      });
      mockGetUserMedia(async () => stream);
      await mediaSession.enterCamera();

      // Tap 1 -> wants ON, Tap 2 -> wants OFF, Tap 3 -> wants ON (back to what tap 1 already applies)
      const p1 = mediaSession.toggleTorch();
      const p2 = mediaSession.toggleTorch();
      const p3 = mediaSession.toggleTorch();
      firstTorch.resolve();
      await Promise.all([p1, p2, p3]);

      expect(torchCalls).toEqual([true]);
      expect(mediaSession.torchOn).toBe(true);

      // Now rapid double-tap from ON: Tap 1 -> OFF (in-flight), Tap 2 -> ON -> should end ON
      const secondTorch = deferred();
      stream.track.applyConstraints = vi.fn(async (constraints) => {
        torchCalls.push(constraints.advanced[0].torch);
        if (torchCalls.length === 2) {
          await secondTorch.promise;
        }
      });

      const q1 = mediaSession.toggleTorch();
      const q2 = mediaSession.toggleTorch();
      secondTorch.resolve();
      await Promise.all([q1, q2]);

      expect(torchCalls).toEqual([true, false, true]);
      expect(mediaSession.torchOn).toBe(true);
    });

    it('tracks mirrorX/mirrorY modifications and resets both via LENS reset', async () => {
      const stream = createMockStream({
        settings: { facingMode: 'environment' },
      });
      mockGetUserMedia(async () => stream);
      await mediaSession.enterCamera('environment');

      expect(mediaSession.mirrored).toBe(false);
      expect(mediaSession.mirrorOverride).toBeNull();
      expect(mediaSession.mirrorY).toBe(false);
      expect(mediaSession.isCameraControlModified('lens')).toBe(false);

      mediaSession.toggleMirrored();
      expect(mediaSession.mirrored).toBe(true);
      expect(mediaSession.mirrorOverride).toBe(true);
      expect(mediaSession.isCameraControlModified('lens')).toBe(true);
      expect(mediaSession.isCameraControlsModified).toBe(true);

      mediaSession.toggleMirrorY();
      expect(mediaSession.mirrorY).toBe(true);

      await mediaSession.resetCameraControl('lens');
      expect(mediaSession.mirrorOverride).toBeNull();
      expect(mediaSession.mirrored).toBe(false);
      expect(mediaSession.mirrorY).toBe(false);
      expect(mediaSession.isCameraControlModified('lens')).toBe(false);
      expect(mediaSession.isCameraControlsModified).toBe(false);

      // FPS validation & reset
      expect(CAMERA_FPS_OPTIONS).toContain(30);
      mediaSession.setTargetFps(30);
      expect(mediaSession.isCameraControlModified('fps')).toBe(true);
      mediaSession.setTargetFps(999); // invalid ignored
      expect(mediaSession.targetFps).toBe(30);
      await mediaSession.resetCameraControl('fps');
      expect(mediaSession.targetFps).toBe(15);
      expect(mediaSession.isCameraControlModified('fps')).toBe(false);
    });
  });
});
