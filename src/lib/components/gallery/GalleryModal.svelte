<script>
  import { tick } from 'svelte';
  import X from '@lucide/svelte/icons/x';
  import Share2 from '@lucide/svelte/icons/share-2';
  import Download from '@lucide/svelte/icons/download';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ImageOff from '@lucide/svelte/icons/image-off';
  import {
    galleryState,
    downloadShootPng,
    shareShootPng,
  } from '../../state/gallery.svelte.js';
  import { triggerHapticPulse, HAPTIC_TAP } from '../../utils/haptics.js';
  import Button from '../ui/Button.svelte';

  const SLIDE_GAP_PX = 16;
  const SNAP_DURATION_MS = 260;

  let { open = false, onClose, onDownloadShoot } = $props();

  let selectedId = $state(null);
  let confirmClearOpen = $state(false);
  let closeBtnEl = $state(null);
  let backBtnEl = $state(null);
  let confirmCancelBtnEl = $state(null);
  let previousFocusEl = null;
  let wasOpen = false;
  let wasConfirmOpen = false;
  let prevBeforeConfirmEl = null;

  // Physical 1:1 swipe carousel state
  let stageEl = $state(null);
  let offsetX = $state(0);
  let animating = $state(false);
  let pendingTargetId = null;
  let animTimer = null;

  const drag = {
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastT: 0,
    velocity: 0,
    locked: null, // 'x' | 'y' | null
  };

  const selectedIndex = $derived(
    selectedId ? galleryState.shoots.findIndex((s) => s.id === selectedId) : -1
  );

  const selectedShoot = $derived(
    selectedIndex >= 0 ? galleryState.shoots[selectedIndex] : null
  );

  const prevShoot = $derived(
    selectedIndex > 0 ? galleryState.shoots[selectedIndex - 1] : null
  );

  const nextShoot = $derived(
    selectedIndex >= 0 && selectedIndex < galleryState.shoots.length - 1
      ? galleryState.shoots[selectedIndex + 1]
      : null
  );

  function clearAnimTimer() {
    if (animTimer !== null) {
      clearTimeout(animTimer);
      animTimer = null;
    }
  }

  function detachSwipeListeners() {
    window.removeEventListener('pointermove', handleWindowPointerMove);
    window.removeEventListener('pointerup', handleWindowPointerEnd);
    window.removeEventListener('pointercancel', handleWindowPointerEnd);
  }

  function resetCarouselMotion() {
    clearAnimTimer();
    detachSwipeListeners();
    drag.pointerId = null;
    drag.locked = null;
    pendingTargetId = null;
    animating = false;
    offsetX = 0;
  }

  $effect(() => {
    if (!open) {
      selectedId = null;
      confirmClearOpen = false;
      resetCarouselMotion();
    }
    return () => {
      detachSwipeListeners();
      clearAnimTimer();
    };
  });

  $effect(() => {
    if (open && !wasOpen) {
      wasOpen = true;
      previousFocusEl =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      tick().then(() => {
        if (open) {
          (backBtnEl || closeBtnEl)?.focus();
        }
      });
    } else if (!open && wasOpen) {
      wasOpen = false;
      const target = previousFocusEl;
      previousFocusEl = null;
      if (target && target.isConnected) {
        tick().then(() => {
          if (!open && target.isConnected) {
            target.focus();
          }
        });
      }
    }
  });

  $effect(() => {
    if (open && confirmClearOpen && !wasConfirmOpen) {
      wasConfirmOpen = true;
      prevBeforeConfirmEl =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      tick().then(() => {
        if (open && confirmClearOpen) {
          confirmCancelBtnEl?.focus();
        }
      });
    } else if (!confirmClearOpen && wasConfirmOpen) {
      wasConfirmOpen = false;
      const target = prevBeforeConfirmEl;
      prevBeforeConfirmEl = null;
      if (open) {
        tick().then(() => {
          if (!open || confirmClearOpen) return;
          if (target && target.isConnected) {
            target.focus();
          } else {
            (backBtnEl || closeBtnEl)?.focus();
          }
        });
      }
    }
  });

  function handleClose() {
    resetCarouselMotion();
    selectedId = null;
    confirmClearOpen = false;
    onClose?.();
  }

  function handleConfirmClear() {
    resetCarouselMotion();
    galleryState.clearShoots();
    confirmClearOpen = false;
    selectedId = null;
  }

  function handleDeleteCurrent() {
    if (!selectedShoot) return;
    triggerHapticPulse(HAPTIC_TAP);
    resetCarouselMotion();
    const idx = selectedIndex;
    const id = selectedShoot.id;
    galleryState.deleteShoot(id);
    const remaining = galleryState.shoots;
    if (remaining.length === 0) {
      selectedId = null;
    } else {
      const nextIdx = Math.min(idx, remaining.length - 1);
      selectedId = remaining[nextIdx].id;
    }
  }

  function finishAnimation() {
    clearAnimTimer();
    const targetId = pendingTargetId;
    pendingTargetId = null;
    animating = false;
    offsetX = 0;
    if (targetId) {
      selectedId = targetId;
    }
  }

  function animateToSlide(delta) {
    if (selectedIndex < 0) return;
    const targetShoot = delta > 0 ? nextShoot : prevShoot;
    if (!targetShoot) {
      animating = true;
      offsetX = 0;
      clearAnimTimer();
      animTimer = setTimeout(finishAnimation, SNAP_DURATION_MS + 20);
      return;
    }

    const width = stageEl?.clientWidth || window.innerWidth || 360;
    const travel = width + SLIDE_GAP_PX;
    triggerHapticPulse(HAPTIC_TAP);
    pendingTargetId = targetShoot.id;
    animating = true;
    offsetX = delta > 0 ? -travel : travel;
    clearAnimTimer();
    animTimer = setTimeout(finishAnimation, SNAP_DURATION_MS + 20);
  }

  function handleStagePointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (confirmClearOpen) return;

    // If a snap animation was mid-flight, settle it immediately before starting a new drag
    if (animating) {
      finishAnimation();
    }

    drag.pointerId = e.pointerId;
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    drag.lastX = e.clientX;
    drag.lastT = performance.now();
    drag.velocity = 0;
    drag.locked = null;

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
  }

  function handleWindowPointerMove(e) {
    if (drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (!drag.locked) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      drag.locked = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      if (drag.locked === 'y') {
        detachSwipeListeners();
        drag.pointerId = null;
        return;
      }
    }

    const now = performance.now();
    const dt = now - drag.lastT;
    if (dt > 0) {
      drag.velocity = (e.clientX - drag.lastX) / dt;
    }
    drag.lastX = e.clientX;
    drag.lastT = now;

    // Apply subtle rubber-band resistance at first / last photo boundaries
    let visualDx = dx;
    if ((dx > 0 && !prevShoot) || (dx < 0 && !nextShoot)) {
      visualDx = dx * 0.26;
    }

    animating = false;
    offsetX = visualDx;
  }

  function handleWindowPointerEnd(e) {
    if (drag.pointerId !== e.pointerId) return;
    detachSwipeListeners();

    const wasLockedX = drag.locked === 'x';
    const velocity = drag.velocity;
    const dx = e.clientX - drag.startX;

    drag.pointerId = null;
    drag.locked = null;

    if (!wasLockedX) return;

    const width = stageEl?.clientWidth || window.innerWidth || 360;
    const threshold = width * 0.22;
    const isFlickNext = velocity < -0.35 && dx < -18;
    const isFlickPrev = velocity > 0.35 && dx > 18;

    if ((dx < -threshold || isFlickNext) && nextShoot) {
      animateToSlide(1);
    } else if ((dx > threshold || isFlickPrev) && prevShoot) {
      animateToSlide(-1);
    } else {
      pendingTargetId = null;
      animating = true;
      offsetX = 0;
      clearAnimTimer();
      animTimer = setTimeout(finishAnimation, SNAP_DURATION_MS + 20);
    }
  }

  function handleTrackTransitionEnd(e) {
    if (e.target !== e.currentTarget || e.propertyName !== 'transform') return;
    if (animating) {
      finishAnimation();
    }
  }

  function handleWindowKeyDown(e) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (confirmClearOpen) {
        confirmClearOpen = false;
      } else if (selectedShoot) {
        resetCarouselMotion();
        selectedId = null;
      } else {
        handleClose();
      }
      return;
    }
    if (selectedShoot && !confirmClearOpen && !animating) {
      if (e.key === 'ArrowRight' && nextShoot) {
        e.preventDefault();
        animateToSlide(1);
      } else if (e.key === 'ArrowLeft' && prevShoot) {
        e.preventDefault();
        animateToSlide(-1);
      }
    }
  }

  async function handleDownload(shoot) {
    triggerHapticPulse(HAPTIC_TAP);
    const ok = await downloadShootPng(shoot);
    if (ok) {
      onDownloadShoot?.(shoot);
    }
  }

  async function handleShare(shoot) {
    triggerHapticPulse(HAPTIC_TAP);
    const outcome = await shareShootPng(shoot);
    if (outcome === 'downloaded') {
      onDownloadShoot?.(shoot);
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

{#if open}
  <div
    class="overlay"
    role="dialog"
    aria-modal="true"
    aria-label="Captured photos gallery"
  >
    <header class="header">
      {#if selectedShoot}
        <button
          bind:this={backBtnEl}
          type="button"
          class="header-icon-btn"
          onclick={() => {
            triggerHapticPulse(HAPTIC_TAP);
            resetCarouselMotion();
            selectedId = null;
          }}
          aria-label="Back to gallery"
          title="Back"
        >
          <ArrowLeft size={20} strokeWidth={1.6} />
        </button>
        <span class="title">{selectedIndex + 1} / {galleryState.count}</span>
      {:else}
        <span class="title">GALLERY ({galleryState.count})</span>
      {/if}

      <div class="header-actions">
        {#if !selectedShoot && galleryState.count > 0}
          <button
            type="button"
            class="header-icon-btn header-icon-danger"
            onclick={() => {
              triggerHapticPulse(HAPTIC_TAP);
              confirmClearOpen = true;
            }}
            aria-label="Delete all photos"
            title="Delete all photos"
          >
            <Trash2 size={19} strokeWidth={1.6} />
          </button>
        {/if}
        <button
          bind:this={closeBtnEl}
          type="button"
          class="header-icon-btn"
          onclick={() => {
            triggerHapticPulse(HAPTIC_TAP);
            handleClose();
          }}
          aria-label="Close gallery"
          title="Close"
        >
          <X size={21} strokeWidth={1.6} />
        </button>
      </div>
    </header>

    <div
      class={[
        'body',
        selectedShoot && 'body-viewer',
        !selectedShoot && galleryState.count > 0 && 'body-grid',
      ]}
    >
      {#if selectedShoot}
        <div class="viewer">
          <div
            bind:this={stageEl}
            class="stage-viewport"
            role="presentation"
            onpointerdown={handleStagePointerDown}
          >
            <div
              class={['stage-track', animating && 'stage-track-anim']}
              style:transform={`translate3d(${offsetX}px, 0, 0)`}
              ontransitionend={handleTrackTransitionEnd}
            >
              <div class="stage-slide stage-slide-prev">
                {#if prevShoot}
                  <div class="paper-stage">
                    <img
                      src={prevShoot.dataUrl}
                      alt={prevShoot.name}
                      class="full-img"
                      draggable="false"
                    />
                  </div>
                {/if}
              </div>

              <div class="stage-slide stage-slide-curr">
                <div class="paper-stage">
                  <img
                    src={selectedShoot.dataUrl}
                    alt={selectedShoot.name}
                    class="full-img"
                    draggable="false"
                  />
                </div>
              </div>

              <div class="stage-slide stage-slide-next">
                {#if nextShoot}
                  <div class="paper-stage">
                    <img
                      src={nextShoot.dataUrl}
                      alt={nextShoot.name}
                      class="full-img"
                      draggable="false"
                    />
                  </div>
                {/if}
              </div>
            </div>
          </div>

          <footer class="viewer-bar" aria-label="Photo actions">
            <button
              type="button"
              class="viewer-icon-btn"
              onclick={() => handleShare(selectedShoot)}
              aria-label="Share photo"
              title="Share"
            >
              <Share2 size={21} strokeWidth={1.6} />
            </button>

            <button
              type="button"
              class="viewer-icon-btn"
              onclick={() => handleDownload(selectedShoot)}
              aria-label="Download photo"
              title="Download"
            >
              <Download size={21} strokeWidth={1.6} />
            </button>

            <button
              type="button"
              class="viewer-icon-btn viewer-icon-danger"
              onclick={handleDeleteCurrent}
              aria-label="Delete photo"
              title="Delete"
            >
              <Trash2 size={21} strokeWidth={1.6} />
            </button>
          </footer>
        </div>
      {:else if galleryState.count === 0}
        <div class="empty">
          <div class="empty-icon" aria-hidden="true">
            <ImageOff size={40} strokeWidth={1.1} />
          </div>
          <p class="empty-title">NO PHOTOS YET</p>
          <p class="empty-sub">USE THE SHUTTER BUTTON TO CAPTURE</p>
        </div>
      {:else}
        <div class="grid">
          {#each galleryState.shoots as shoot (shoot.id)}
            <button
              type="button"
              class="grid-tile"
              onclick={() => {
                triggerHapticPulse(HAPTIC_TAP);
                resetCarouselMotion();
                selectedId = shoot.id;
              }}
              aria-label={`Open ${shoot.name}`}
            >
              <img
                src={shoot.dataUrl}
                alt=""
                class="thumb-img"
                loading="lazy"
                decoding="async"
              />
            </button>
          {/each}
        </div>
      {/if}
    </div>

    {#if confirmClearOpen}
      <div
        class="confirm-backdrop"
        role="presentation"
        onclick={(e) => {
          if (e.target === e.currentTarget) confirmClearOpen = false;
        }}
      >
        <div
          class="confirm-dialog"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-clear-title"
          aria-describedby="confirm-clear-desc"
        >
          <p id="confirm-clear-title" class="confirm-title">DELETE ALL PHOTOS?</p>
          <p id="confirm-clear-desc" class="confirm-sub">
            ALL {galleryState.count} CAPTURED PHOTOS WILL BE PERMANENTLY REMOVED.
          </p>
          <div class="confirm-actions">
            <Button
              bind:el={confirmCancelBtnEl}
              class="confirm-btn"
              onclick={() => {
                confirmClearOpen = false;
              }}
            >
              CANCEL
            </Button>
            <Button
              variant="danger"
              class="confirm-btn"
              onclick={handleConfirmClear}
            >
              DELETE ALL
            </Button>
          </div>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: var(--z-modal);
    display: flex;
    flex-direction: column;
    background-color: #000000;
    color: var(--color-text);
    font-weight: 300;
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
  }

  .title {
    font-size: var(--text-sm);
    font-weight: 300;
    letter-spacing: 0.08em;
    color: var(--color-text);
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
    border: none;
    background: transparent;
    color: var(--color-text);
    cursor: pointer;
    transition: transform 0.1s ease;
  }

  .header-icon-btn:active {
    transform: scale(0.92);
  }

  .header-icon-danger {
    color: var(--color-danger);
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-4);
    padding-bottom: calc(var(--space-4) + var(--safe-bottom));
    -webkit-overflow-scrolling: touch;
  }

  .body-grid {
    padding: 3px;
    padding-bottom: calc(var(--space-4) + var(--safe-bottom));
  }

  .body-viewer {
    padding: 0;
    overflow: hidden;
  }

  .empty {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    gap: var(--space-2);
  }

  .empty-icon {
    color: var(--color-text-muted);
    margin-bottom: var(--space-2);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .empty-title {
    font-size: var(--text-md);
    font-weight: 300;
    letter-spacing: 0.08em;
    color: var(--color-text);
  }

  .empty-sub {
    font-size: var(--text-xs);
    font-weight: 300;
    letter-spacing: 0.06em;
    color: var(--color-text-muted);
  }

  /* Native phone-style 3-column square photo grid */
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 3px;
  }

  @media (min-width: 640px) {
    .grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }

  @media (min-width: 960px) {
    .grid {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
  }

  .grid-tile {
    position: relative;
    padding: 0;
    border: none;
    background: #f2f0ea url('../../../assets/paper-texture.webp') center / cover no-repeat;
    cursor: pointer;
    display: block;
    width: 100%;
    aspect-ratio: 1;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
  }

  .grid-tile:active {
    opacity: 0.8;
  }

  .thumb-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    image-rendering: pixelated;
    mix-blend-mode: multiply;
    opacity: 0.88;
  }

  /* Full-screen swipeable single photo viewer */
  .viewer {
    height: 100%;
    display: flex;
    flex-direction: column;
    background-color: #000000;
  }

  .stage-viewport {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background-color: #000000;
    touch-action: pan-y;
    user-select: none;
    -webkit-user-select: none;
  }

  .stage-track {
    position: absolute;
    inset: 0;
    will-change: transform;
  }

  .stage-track-anim {
    transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .stage-slide {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 100%;
  }

  .stage-slide-prev {
    left: calc(-100% - 16px);
  }

  .stage-slide-curr {
    left: 0;
  }

  .stage-slide-next {
    left: calc(100% + 16px);
  }

  .paper-stage {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    background: #f2f0ea url('../../../assets/paper-texture.webp') center / cover no-repeat;
    overflow: hidden;
  }

  .full-img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    image-rendering: pixelated;
    mix-blend-mode: multiply;
    opacity: 0.88;
    user-select: none;
    -webkit-user-select: none;
    pointer-events: none;
  }

  /* All-black bottom action bar (Share / Download / Delete) */
  .viewer-bar {
    display: flex;
    align-items: center;
    justify-content: space-around;
    padding: 0.85rem var(--space-5) calc(0.85rem + var(--safe-bottom));
    background-color: #000000;
    flex-shrink: 0;
  }

  .viewer-icon-btn {
    width: 3rem;
    height: 3rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--color-text);
    cursor: pointer;
    transition: transform 0.1s ease;
  }

  .viewer-icon-btn:active {
    transform: scale(0.9);
  }

  .viewer-icon-danger {
    color: var(--color-danger);
  }

  /* Confirm clear-all popup */
  .confirm-backdrop {
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-modal) + 10);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-4);
    background-color: rgba(0, 0, 0, 0.8);
  }

  .confirm-dialog {
    width: 100%;
    max-width: 19rem;
    padding: var(--space-4);
    background-color: #000000;
    border: 1px solid var(--color-border-subtle);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    text-align: center;
  }

  .confirm-title {
    font-size: var(--text-md);
    font-weight: 300;
    letter-spacing: 0.08em;
    color: var(--color-text);
  }

  .confirm-sub {
    font-size: var(--text-xs);
    font-weight: 300;
    letter-spacing: 0.05em;
    color: var(--color-text-muted);
    line-height: 1.5;
  }

  .confirm-actions {
    display: flex;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }

  .confirm-actions :global(.confirm-btn) {
    flex: 1 1 0;
    padding: var(--space-2) var(--space-3);
  }
</style>
