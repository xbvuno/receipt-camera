<script>
  import { onMount, onDestroy } from 'svelte';
  import ImagePlus from '@lucide/svelte/icons/image-plus';
  import Images from '@lucide/svelte/icons/images';
  import Camera from '@lucide/svelte/icons/camera';
  import SwitchCamera from '@lucide/svelte/icons/switch-camera';
  import Zap from '@lucide/svelte/icons/zap';
  import X from '@lucide/svelte/icons/x';
  import { mediaSession } from './lib/state/mediaSession.svelte.js';
  import {
    resizeState,
    adjustmentsState,
    ditherState,
  } from './lib/state/settings.svelte.js';
  import { galleryState } from './lib/state/gallery.svelte.js';
  import { DitherEngine } from './lib/engine/DitherEngine.js';
  import SwipeCarousel from './lib/components/ui/SwipeCarousel.svelte';
  import Button from './lib/components/ui/Button.svelte';
  import CameraPanel from './lib/components/panels/CameraPanel.svelte';
  import ResizePanel from './lib/components/panels/ResizePanel.svelte';
  import AdjustmentsPanel from './lib/components/panels/AdjustmentsPanel.svelte';
  import DitherPanel from './lib/components/panels/DitherPanel.svelte';
  import GalleryModal from './lib/components/gallery/GalleryModal.svelte';
  import { triggerHapticPulse, HAPTIC_TAP, HAPTIC_SNAP } from './lib/utils/haptics.js';
  import { preloadSnapSound, playSnapSound } from './lib/utils/snapSound.js';

  const SHUTTER_KEYS = new Set([
    'AudioVolumeUp',
    'AudioVolumeDown',
    'VolumeUp',
    'VolumeDown',
    'Camera',
  ]);

  let engine = $state.raw(null);
  let outputCanvas = $state(null);
  let fileInput = $state(null);

  let activeTab = $state('adjust');
  let isDesktop = $state(
    typeof window !== 'undefined' ? window.innerWidth >= 860 : false
  );
  let panelCollapsed = $state(
    typeof window !== 'undefined' ? window.innerWidth < 860 : true
  );
  const panelOpen = $derived(isDesktop || !panelCollapsed);
  let galleryOpen = $state(false);
  let flash = $state(false);
  let toast = $state('');
  let dragActive = $state(false);

  let pickerOpen = false;
  let snapSeq = 0;
  let toastTimer = null;
  let flashTimer = null;
  let focusTimer = null;
  let snapTimer = null;

  const cameraStarting = $derived(mediaSession.cameraStatus === 'starting');

  const navItems = $derived.by(() => {
    const items = [];
    if (!mediaSession.isImportMode) {
      items.push({
        id: 'camera',
        label: 'CAMERA',
        modified: mediaSession.isCameraControlsModified,
      });
    }
    items.push(
      { id: 'resize', label: 'RESIZE', modified: resizeState.isModified },
      {
        id: 'adjust',
        label: 'ADJUST',
        modified: adjustmentsState.isModified || ditherState.isAmountModified,
      },
      { id: 'dither', label: 'DITHER', modified: ditherState.isControlsModified }
    );
    return items;
  });

  $effect(() => {
    if (mediaSession.isImportMode && activeTab === 'camera') {
      activeTab = 'adjust';
    }
  });

  function getRenderParams() {
    return {
      ratio: resizeState.ratio,
      width: resizeState.width,
      scale: resizeState.scale,
      adjustments: {
        gamma: adjustmentsState.gamma,
        blacks: adjustmentsState.blacks,
        whites: adjustmentsState.whites,
        contrast: adjustmentsState.contrast,
      },
      dither: {
        enabled: ditherState.enabled,
        method: ditherState.method,
        amount: ditherState.amount,
        matrixScale: ditherState.matrixScale,
        seed: ditherState.seed,
      },
    };
  }

  function showToast(message) {
    toast = message;
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast = '';
      toastTimer = null;
    }, 2000);
  }

  function clearFocusTimer() {
    if (focusTimer !== null) {
      clearTimeout(focusTimer);
      focusTimer = null;
    }
  }

  function handlePickImage() {
    // Stop camera hardware synchronously BEFORE opening Android's gallery picker
    clearFocusTimer();
    pickerOpen = true;
    mediaSession.pauseCameraForPicker();
    fileInput?.click();
  }

  async function handleFileChange(e) {
    pickerOpen = false;
    clearFocusTimer();
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      mediaSession.resumeCameraIfCancelled();
      return;
    }
    const ok = await mediaSession.enterImport(file);
    if (ok) {
      showToast('IMAGE LOADED');
    } else {
      if (mediaSession.isCameraMode) {
        mediaSession.resumeCameraIfCancelled();
      }
      showToast(
        mediaSession.importError ||
          (file.type && !file.type.startsWith('image/')
            ? 'UNSUPPORTED FILE'
            : 'FAILED TO LOAD IMAGE')
      );
    }
  }

  function handlePickerCancel() {
    pickerOpen = false;
    clearFocusTimer();
    mediaSession.resumeCameraIfCancelled();
  }

  function triggerShutter() {
    if (cameraStarting) return;
    if (mediaSession.hasActiveMedia) {
      handleSnap();
    } else {
      triggerHapticPulse(HAPTIC_TAP);
      mediaSession.enterCamera();
    }
  }

  function handleSnap() {
    const canvas = outputCanvas;
    if (!canvas || !canvas.width || !canvas.height || !mediaSession.canSnap) {
      showToast('CAMERA NOT READY');
      return;
    }

    mediaSession.freezePreview(500);
    playSnapSound(0.65);
    triggerHapticPulse(HAPTIC_SNAP);

    flash = true;
    if (flashTimer !== null) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flash = false;
      flashTimer = null;
    }, 70);

    const width = canvas.width;
    const height = canvas.height;
    if (snapTimer !== null) clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      snapTimer = null;
      const dataUrl = canvas.toDataURL('image/png');
      const timestamp = Date.now();
      galleryState.addShoot({
        id: `snap-${timestamp}-${++snapSeq}`,
        name: `receipt-snap-${timestamp}`,
        dataUrl,
        width,
        height,
        timestamp,
      });
    }, 0);
  }

  async function handleDrop(e) {
    e.preventDefault();
    dragActive = false;
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      showToast('UNSUPPORTED FILE');
      return;
    }
    const ok = await mediaSession.enterImport(file);
    if (ok) {
      showToast('IMAGE LOADED');
    } else {
      showToast(mediaSession.importError || 'FAILED TO LOAD IMAGE');
    }
  }

  function handleNavSelect(id, { viaSwipe }) {
    if (viaSwipe) {
      activeTab = id;
      return;
    }
    if (isDesktop) {
      activeTab = id;
      panelCollapsed = false;
      return;
    }
    if (activeTab === id && !panelCollapsed) {
      panelCollapsed = true;
    } else {
      activeTab = id;
      panelCollapsed = false;
    }
  }

  // Mount DitherEngine, start in Camera Mode, preload snap.mp3, wire global listeners
  onMount(() => {
    engine = new DitherEngine();
    mediaSession.enterCamera();
    preloadSnapSound();

    const unlock = () => preloadSnapSound();
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });

    const onWindowFocus = () => {
      if (!pickerOpen) return;
      clearFocusTimer();
      focusTimer = setTimeout(() => {
        focusTimer = null;
        if (pickerOpen) {
          pickerOpen = false;
          mediaSession.resumeCameraIfCancelled();
        }
      }, 500);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        mediaSession.pauseCameraForVisibility();
      } else {
        mediaSession.resumeCameraFromVisibility();
      }
    };

    const onPageHide = () => {
      mediaSession.dispose();
    };

    const onPaste = (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            mediaSession.enterImport(file).then((ok) => {
              if (ok) {
                showToast('IMAGE PASTED');
              } else {
                showToast(mediaSession.importError || 'FAILED TO LOAD IMAGE');
              }
            });
          }
          break;
        }
      }
    };

    const mq = window.matchMedia('(min-width: 860px)');
    const onMqChange = (ev) => {
      isDesktop = ev.matches;
      if (ev.matches) panelCollapsed = false;
    };
    mq.addEventListener?.('change', onMqChange);

    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('paste', onPaste);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      mq.removeEventListener?.('change', onMqChange);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('paste', onPaste);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  });

  onDestroy(() => {
    if (toastTimer !== null) clearTimeout(toastTimer);
    if (flashTimer !== null) clearTimeout(flashTimer);
    if (focusTimer !== null) clearTimeout(focusTimer);
    if (snapTimer !== null) clearTimeout(snapTimer);
    engine?.destroy();
    engine = null;
    mediaSession.dispose();
  });

  // 1. Keep output canvas attached to DitherEngine
  $effect(() => {
    engine?.attachCanvas(outputCanvas);
  });

  // 2. Invalidate stale worker frames when switching modes or replacing imported bitmap
  $effect(() => {
    void mediaSession.mode;
    void mediaSession.importBitmap;
    engine?.invalidate();
  });

  // 3. Drive camera loop when active in camera mode
  $effect(() => {
    const eng = engine;
    const mode = mediaSession.mode;
    const status = mediaSession.cameraStatus;
    const stream = mediaSession.cameraStream;

    if (!eng || mode !== 'camera' || status !== 'active' || !stream) {
      eng?.stopCameraLoop();
      return;
    }

    eng.startCameraLoop(
      stream,
      () => ({ x: mediaSession.mirrored, y: mediaSession.mirrorY }),
      () => getRenderParams()
    );

    return () => {
      eng.stopCameraLoop();
    };
  });

  // 4. Re-render imported image (or refresh live camera params) whenever bitmap or settings change
  $effect(() => {
    const eng = engine;
    const mode = mediaSession.mode;
    const bitmap = mediaSession.importBitmap;
    const status = mediaSession.cameraStatus;
    const params = getRenderParams();

    if (!eng) return;

    if (mode === 'import' && bitmap) {
      eng.renderSource(bitmap, params);
    } else if (mode === 'camera' && status === 'active') {
      eng.renderSource(undefined, params);
    }
  });

  // 5. Hardware volume / Camera / Space shutter trigger
  $effect(() => {
    if (!mediaSession.hasActiveMedia || galleryOpen) return;

    const onKeyDown = (e) => {
      if (e.repeat) return;
      const target = e.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) {
        return;
      }

      if (SHUTTER_KEYS.has(e.key)) {
        e.preventDefault();
        handleSnap();
        return;
      }

      if (e.code === 'Space') {
        if (
          target instanceof Element &&
          target.closest(
            'button, a, input, textarea, select, [role="button"], [role="radio"], [role="tab"], [role="slider"]'
          )
        ) {
          return;
        }
        e.preventDefault();
        handleSnap();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
</script>

<div
  class="shell"
  role="presentation"
  ondragover={(e) => {
    e.preventDefault();
    if (!dragActive) dragActive = true;
  }}
  ondragleave={(e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) dragActive = false;
  }}
  ondrop={handleDrop}
>
  <input
    bind:this={fileInput}
    type="file"
    accept="image/*"
    onchange={handleFileChange}
    oncancel={handlePickerCancel}
    hidden
  />

  <header class="header" inert={galleryOpen}>
    <div class="brand">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="brand-icon"
        aria-hidden="true"
      >
        <path d="M14 8H8" />
        <path d="M10 12H8" />
        <path d="M6.5 21.039a1.3 1.3 0 0 0-.367.161l-.433.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1V3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v7.5" />
        <path d="M14.3 12.5h3.4a1 1 0 0 1 .9.55l.45.95H20.5a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 10 20.5v-5a1.5 1.5 0 0 1 1.5-1.5h1.45l.45-.95a1 1 0 0 1 .9-.55z" />
        <circle cx="16" cy="18" r="1.5" />
      </svg>
      <h1 class="brand-name">RECEIPT CAMERA</h1>
    </div>

    <div class="header-actions">
      {#if mediaSession.isCameraMode && mediaSession.cameraStatus === 'active' && mediaSession.torchSupported}
        <button
          type="button"
          class={['header-icon-btn', mediaSession.torchOn && 'header-icon-btn-active']}
          onpointerdown={() => triggerHapticPulse(HAPTIC_TAP)}
          onclick={() => mediaSession.toggleTorch()}
          aria-pressed={mediaSession.torchOn}
          aria-label="Toggle torch"
          title="Toggle torch"
        >
          <Zap size={20} strokeWidth={1.6} />
        </button>
      {/if}
      {#if mediaSession.isCameraMode && mediaSession.cameraStatus === 'active'}
        <button
          type="button"
          class="header-icon-btn"
          onpointerdown={() => triggerHapticPulse(HAPTIC_TAP)}
          onclick={() => mediaSession.flipCamera()}
          aria-label="Flip camera"
          title="Flip camera"
        >
          <SwitchCamera size={20} strokeWidth={1.6} />
        </button>
      {/if}
    </div>
  </header>

  <div class="body" inert={galleryOpen}>
    <section class="viewport" aria-label="Preview">
      {#if !mediaSession.hasActiveMedia}
        <div class="empty-state">
          <p class="empty-title">
            {mediaSession.importLoading
              ? 'LOADING IMAGE...'
              : cameraStarting
                ? 'STARTING CAMERA...'
                : '1-BIT THERMAL CAMERA'}
          </p>
          <p class="empty-sub">
            {(mediaSession.isImportMode
              ? mediaSession.importError
              : mediaSession.cameraError) ||
              'ALLOW CAMERA ACCESS OR IMPORT AN IMAGE'}
          </p>
          <div class="empty-actions">
            <Button
              onclick={() => mediaSession.enterCamera()}
              disabled={cameraStarting}
              class="empty-btn empty-btn-primary"
            >
              <Camera size={16} strokeWidth={1.5} />
              {cameraStarting ? 'STARTING...' : 'CAMERA MODE'}
            </Button>
            <Button onclick={handlePickImage} class="empty-btn empty-btn-secondary">
              <ImagePlus size={16} strokeWidth={1.5} />
              IMPORT IMAGE
            </Button>
          </div>
        </div>
      {:else}
        <div class="canvas-frame">
          <canvas
            bind:this={outputCanvas}
            class="canvas"
          ></canvas>
          {#if flash}
            <div class="shutter-flash"></div>
          {/if}
        </div>
      {/if}

      {#if dragActive}
        <div class="drop-overlay">
          <span>DROP IMAGE TO LOAD</span>
        </div>
      {/if}

      <div class={['toast', !toast && 'toast-hidden']} role="status" aria-live="polite">
        {toast}
      </div>
    </section>

    <aside class="dock">
      {#if panelOpen}
        <div class="dock-content">
          {#if activeTab === 'camera' && !mediaSession.isImportMode}
            <CameraPanel disabled={galleryOpen} />
          {:else if activeTab === 'resize'}
            <ResizePanel disabled={galleryOpen} />
          {:else if activeTab === 'adjust'}
            <AdjustmentsPanel disabled={galleryOpen} />
          {:else if activeTab === 'dither'}
            <DitherPanel />
          {/if}
        </div>
      {/if}

      <SwipeCarousel
        variant="nav"
        items={navItems}
        activeId={activeTab}
        highlighted={panelOpen}
        ariaLabel="Editor sections"
        onSelect={handleNavSelect}
        class="tab-bar"
      />

      <!-- ALL-BLACK BOTTOM SHUTTER BAR -->
      <footer class="shutter-bar" aria-label="Camera shutter bar">
        {#if mediaSession.isImportMode}
          <button
            type="button"
            class="bar-side-btn"
            onpointerdown={() => triggerHapticPulse(HAPTIC_TAP)}
            onclick={() => mediaSession.enterCamera()}
            aria-label="Exit import mode"
            title="Exit import mode"
          >
            <X size={24} strokeWidth={1.6} />
          </button>
        {:else}
          <button
            type="button"
            class="bar-side-btn"
            onpointerdown={() => triggerHapticPulse(HAPTIC_TAP)}
            onclick={handlePickImage}
            aria-label="Import image from gallery"
            title="Import image"
          >
            <ImagePlus size={22} strokeWidth={1.6} />
          </button>
        {/if}

        <button
          type="button"
          class="shutter-circle-btn"
          onpointerdown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            triggerShutter();
          }}
          onclick={(e) => {
            if (e.detail === 0) triggerShutter();
          }}
          onkeydown={(e) => {
            if (e.repeat) return;
            if (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') {
              e.preventDefault();
              e.stopPropagation();
              triggerShutter();
            }
          }}
          disabled={cameraStarting}
          aria-label={mediaSession.hasActiveMedia ? 'Capture photo' : 'Open camera'}
          title={mediaSession.hasActiveMedia ? 'Snap photo' : 'Open camera'}
        >
          <span class="shutter-circle-inner"></span>
        </button>

        <button
          type="button"
          class="bar-side-btn gallery-btn"
          onpointerdown={() => triggerHapticPulse(HAPTIC_TAP)}
          onclick={() => {
            galleryOpen = true;
          }}
          aria-label="Open captured photos gallery"
          title="Gallery"
        >
          {#if galleryState.count > 0}
            <span class="gallery-count">{galleryState.count}</span>
            <span class="gallery-thumb-wrap">
              <img
                src={galleryState.shoots[0].dataUrl}
                alt=""
                class="gallery-thumb"
              />
            </span>
          {:else}
            <Images size={22} strokeWidth={1.6} />
          {/if}
        </button>
      </footer>
    </aside>
  </div>

  <GalleryModal
    open={galleryOpen}
    onClose={() => {
      galleryOpen = false;
    }}
    onDownloadShoot={() => showToast('SAVED SNAP')}
  />
</div>

<style>
  .shell {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    background-color: var(--color-bg);
    color: var(--color-text);
    font-weight: 300;
    overflow: hidden;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    min-height: calc(2.5rem + var(--space-2) * 2 + var(--safe-top));
    padding: calc(var(--space-2) + var(--safe-top)) var(--space-4) var(--space-2);
    background-color: #000000;
    flex-shrink: 0;
    z-index: var(--z-header);
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    color: var(--color-text);
    user-select: none;
    -webkit-user-select: none;
  }

  .brand-icon {
    flex-shrink: 0;
    display: block;
  }

  .brand-name {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: 300;
    letter-spacing: 0.08em;
    line-height: 1;
    white-space: nowrap;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .header-icon-btn {
    width: 2.5rem;
    height: 2.5rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    color: var(--color-text);
    cursor: pointer;
    transition: color 0.15s ease, transform 0.1s ease;
  }

  .header-icon-btn:active {
    transform: scale(0.92);
  }

  .header-icon-btn-active {
    color: var(--color-modified);
  }

  .body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .viewport {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    background: #f2f0ea url('./assets/paper-texture.webp') center / cover no-repeat;
    overflow: hidden;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: var(--space-2);
    width: 100%;
    max-width: 20rem;
    padding: var(--space-4);
  }

  .empty-title {
    font-size: var(--text-md);
    font-weight: var(--font-weight-light);
    letter-spacing: 0.08em;
    color: var(--color-bg);
  }

  .empty-sub {
    font-size: var(--text-xs);
    font-weight: var(--font-weight-light);
    letter-spacing: 0.06em;
    color: color-mix(in srgb, var(--color-bg) 70%, transparent);
    margin-bottom: var(--space-3);
  }

  .empty-actions {
    display: flex;
    flex-direction: column;
    width: 100%;
    gap: var(--space-2);
  }

  .empty-actions :global(.empty-btn) {
    width: 100%;
    padding: var(--space-3) var(--space-4);
  }

  .empty-actions :global(.empty-btn-primary) {
    background-color: #000000;
    color: var(--color-text);
    border: 1px solid #000000;
  }

  .empty-actions :global(.empty-btn-secondary) {
    background-color: transparent;
    color: var(--color-bg);
    font-weight: var(--font-weight-light);
    border: 1px solid color-mix(in srgb, var(--color-bg) 55%, transparent);
  }

  .canvas-frame {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    max-width: 100%;
    max-height: 100%;
    width: 100%;
    height: 100%;
  }

  .canvas {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border: none;
    background: transparent;
    mix-blend-mode: multiply;
    opacity: 0.86;
  }

  .shutter-flash {
    position: absolute;
    inset: 0;
    background: #ffffff;
    opacity: 0.7;
    pointer-events: none;
  }

  .drop-overlay {
    position: absolute;
    inset: var(--space-2);
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--color-floating-bg);
    border: 1px dashed var(--color-text);
    font-size: var(--text-md);
    font-weight: 300;
    letter-spacing: 0.08em;
    color: var(--color-text);
    z-index: var(--z-overlay);
  }

  .toast {
    position: absolute;
    top: var(--space-3);
    left: 50%;
    transform: translateX(-50%);
    padding: var(--space-2) var(--space-4);
    background: var(--color-text);
    color: #000000;
    font-size: var(--text-xs);
    font-weight: var(--font-weight-light);
    letter-spacing: 0.08em;
    z-index: var(--z-toast);
    pointer-events: none;
  }

  .toast-hidden {
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    opacity: 0;
    clip-path: inset(50%);
  }

  /* Mobile-first bottom dock (content floats over viewport without shrinking it) */
  .dock {
    position: relative;
    display: flex;
    flex-direction: column;
    background-color: #000000;
    border-top: none;
    flex-shrink: 0;
    z-index: 15;
  }

  .dock-content {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 100%;
    max-height: 48dvh;
    background-color: rgba(0, 0, 0, 0.72);
    border-top: none;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
  }

  /* All-black bottom camera shutter bar */
  .shutter-bar {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    justify-items: center;
    padding: 1.25rem var(--space-5) calc(1.25rem + var(--safe-bottom));
    background-color: #000000;
    border-top: none;
    flex-shrink: 0;
  }

  .shutter-bar > :first-child {
    justify-self: start;
  }

  .shutter-bar > :last-child {
    justify-self: end;
  }

  .bar-side-btn {
    width: 2.9rem;
    height: 2.9rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    color: var(--color-text);
    cursor: pointer;
    transition: transform 0.1s ease;
  }

  .bar-side-btn:active {
    transform: scale(0.94);
  }

  .shutter-circle-btn {
    width: 3.75rem;
    height: 3.75rem;
    border-radius: 50%;
    border: 3px solid var(--color-text);
    background: transparent;
    padding: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: transform 0.1s ease, opacity 0.15s ease;
  }

  .shutter-circle-btn:active:not(:disabled) {
    transform: scale(0.92);
  }

  .shutter-circle-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .shutter-circle-inner {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background-color: var(--color-text);
    display: block;
  }

  .gallery-btn {
    width: auto;
    min-width: 2.9rem;
    gap: 0.65rem;
  }

  .gallery-thumb-wrap {
    width: 2.9rem;
    height: 2.9rem;
    flex-shrink: 0;
    display: block;
    border-radius: 6px;
    background: #f2f0ea url('./assets/paper-texture.webp') center / cover no-repeat;
    overflow: hidden;
  }

  .gallery-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    image-rendering: pixelated;
    mix-blend-mode: multiply;
    opacity: 0.88;
  }

  .gallery-count {
    color: var(--color-text);
    font-size: var(--text-md);
    font-weight: 300;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }

  /* Desktop layout (>= 860px) */
  @media (min-width: 860px) {
    .shell {
      display: grid;
      grid-template-columns: 1fr 24rem;
      grid-template-rows: auto 1fr;
    }

    .body {
      display: contents;
    }

    .viewport {
      grid-column: 1;
      grid-row: 1 / -1;
      padding: 1.5rem;
    }

    .header {
      grid-column: 2;
      grid-row: 1;
      border-left: 1px solid var(--color-border-subtle);
    }

    /* Rotate portrait thermal receipt -90deg so it fills landscape desktop viewport coherently */
    .canvas-frame {
      container-type: size;
      overflow: hidden;
    }

    .canvas {
      width: 100cqh;
      height: 100cqw;
      max-width: none;
      max-height: none;
      transform: rotate(-90deg);
    }

    .dock {
      grid-column: 2;
      grid-row: 2;
      width: 100%;
      max-height: none;
      height: 100%;
      min-height: 0;
      background-color: #000000;
      border-top: none;
      border-left: 1px solid var(--color-border-subtle);
    }

    .dock :global(.tab-bar) {
      order: 1;
      border-top: 1px solid var(--color-border-subtle);
      border-bottom: 1px solid var(--color-border-subtle);
    }

    .dock-content {
      order: 2;
      position: static;
      max-height: none;
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      border-top: none;
      background-color: #000000;
    }

    .shutter-bar {
      order: 3;
      padding: 1.15rem var(--space-4);
      border-top: 1px solid var(--color-border-subtle);
    }
  }
</style>
