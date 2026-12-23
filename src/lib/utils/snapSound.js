import snapSoundUrl from '../../assets/sounds/snap.mp3';

let audioCtx = null;
let decodedBuffer = null;
let loadingPromise = null;

function clampVolume(volume) {
  const num = Number(volume);
  if (!Number.isFinite(num)) return 0.6;
  return Math.min(1, Math.max(0, num));
}

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  if (audioCtx && audioCtx.state === 'closed') {
    audioCtx = null;
    decodedBuffer = null;
    loadingPromise = null;
  }
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  return audioCtx;
}

/**
 * Preload & decode snap.mp3 into a Web Audio AudioBuffer so playback has <5ms latency.
 * Safe to call early and on first user gesture (to resume suspended AudioContext on mobile).
 */
export function preloadSnapSound() {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  if (decodedBuffer || loadingPromise) return;

  const activeCtx = ctx;
  loadingPromise = fetch(snapSoundUrl)
    .then((res) => {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res.arrayBuffer();
    })
    .then((buf) => activeCtx.decodeAudioData(buf))
    .then((audioBuf) => {
      if (audioCtx === activeCtx) {
        decodedBuffer = audioBuf;
      }
    })
    .catch(() => {
      if (audioCtx === activeCtx) {
        loadingPromise = null;
      }
    });
}

export function playSnapSound(volume = 0.6) {
  const safeVolume = clampVolume(volume);
  const ctx = getAudioContext();
  if (ctx && decodedBuffer) {
    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const source = ctx.createBufferSource();
      source.buffer = decodedBuffer;
      const gain = ctx.createGain();
      gain.gain.value = safeVolume;
      source.connect(gain);
      gain.connect(ctx.destination);
      source.start(0);
      return;
    } catch {
      // fall through to HTMLAudioElement fallback
    }
  } else if (ctx && decodedBuffer === null && !loadingPromise) {
    preloadSnapSound();
  }

  // Fallback if buffer hasn't finished decoding yet
  try {
    const audio = new Audio(snapSoundUrl);
    audio.volume = safeVolume;
    audio.play().catch(() => {});
  } catch {
    // ignore
  }
}
