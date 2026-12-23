<script>
  import {
    triggerHapticPulse,
    HAPTIC_TAP,
    HAPTIC_TICK,
    HAPTIC_RESET,
  } from '../../utils/haptics.js';

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  const valueToPercent = (v, min, max) => {
    const range = Math.max(0.00001, max - min);
    const pct = ((v - min) / range) * 100;
    return Number.isFinite(pct) ? clamp(pct, 0, 100) : 0;
  };

  const snapValue = (v, min, max, step) => {
    if (!Number.isFinite(v)) return NaN;
    let stepped;
    if (!(step > 0)) {
      stepped = v;
    } else if (min < 0 && max > 0) {
      stepped = Math.round(v / step) * step;
    } else {
      stepped = Math.round((v - min) / step) * step + min;
    }
    const res = clamp(Number(stepped.toFixed(10)), min, max);
    return Math.abs(res) < 1e-9 ? 0 : res;
  };

  const percentToValue = (p, min, max, step) => {
    const range = Math.max(0.00001, max - min);
    const raw = min + (p / 100) * range;
    return snapValue(raw, min, max, step);
  };

  let {
    min = -10,
    max = 10,
    step = 0.01,
    value = 0,
    defaultValue = undefined,
    onChange = undefined,
    label = undefined,
    isSelected = false,
    disabled = false,
    vertical = false,
  } = $props();

  let trackEl = $state(null);
  let containerEl = $state(null);

  let latestValue = 0;

  const resolvedAriaLabel = $derived(label || 'Slider');

  const numMin = $derived(Number(min));
  const numMax = $derived(Number(max));
  const numStep = $derived(Number(step));
  const numValue = $derived(Number(value));

  $effect.pre(() => {
    latestValue = numValue;
  });

  const thumbPct = $derived(valueToPercent(numValue, numMin, numMax));

  const defaultThumbPct = $derived.by(() => {
    if (defaultValue === undefined) return null;
    const snapped = snapValue(Number(defaultValue), numMin, numMax, numStep);
    return valueToPercent(snapped, numMin, numMax);
  });

  const isModified = $derived(
    defaultValue !== undefined && Math.abs(numValue - Number(defaultValue)) > 1e-6
  );

  const MAX_TICKS = 100;

  function pickTickStride(totalSteps) {
    if (totalSteps <= MAX_TICKS) return 1;
    let decade = 1;
    while (decade < 1e12) {
      for (const factor of [1, 2, 5]) {
        const stride = factor * decade;
        if (totalSteps / stride <= MAX_TICKS) return stride;
      }
      decade *= 10;
    }
    return Math.ceil(totalSteps / MAX_TICKS);
  }

  const ticks = $derived.by(() => {
    const range = numMax - numMin;
    if (!Number.isFinite(range) || range <= 0 || !Number.isFinite(numStep) || numStep <= 0) {
      return [];
    }

    const totalSteps = Math.round(range / numStep);
    if (totalSteps <= 1) return [];

    const stride = pickTickStride(totalSteps);
    const result = [];
    const seen = new Set();

    const pushTick = (raw) => {
      const snapped = snapValue(raw, numMin, numMax, numStep);
      if (snapped > numMin + 1e-5 && snapped < numMax - 1e-5) {
        const key = snapped.toFixed(8);
        if (!seen.has(key)) {
          seen.add(key);
          result.push(((snapped - numMin) / range) * 100);
        }
      }
    };

    if (stride === 1) {
      for (let i = 1; i < totalSteps; i++) {
        pushTick(numMin + i * numStep);
      }
      return result;
    }

    const tickStep = numStep * stride;
    if (numMin < 0 && numMax > 0) {
      for (let v = -tickStep; v > numMin + 1e-5; v -= tickStep) {
        pushTick(v);
      }
      pushTick(0);
      for (let v = tickStep; v < numMax - 1e-5; v += tickStep) {
        pushTick(v);
      }
    } else {
      const start = Math.ceil((numMin + 1e-5) / tickStep) * tickStep;
      for (let v = start; v < numMax - 1e-5; v += tickStep) {
        pushTick(v);
      }
    }

    return result;
  });

  function commitValue(next) {
    if (disabled) return;
    const currVal = Number(latestValue);
    const base = typeof next === 'function' ? next(currVal) : Number(next);
    const clamped = snapValue(base, numMin, numMax, numStep);
    if (!Number.isFinite(clamped)) return;

    if (typeof onChange === 'function' && !(Math.abs(clamped - currVal) <= 1e-7)) {
      latestValue = clamped;
      onChange(clamped);
    }
  }

  function stepUp(t = 1) {
    const curr = Number(latestValue);
    if (!Number.isNaN(curr) && !Number.isNaN(numMax) && curr >= numMax - 1e-5) return;
    commitValue(curr + numStep * t);
  }

  function stepDown(t = 1) {
    const curr = Number(latestValue);
    if (!Number.isNaN(curr) && !Number.isNaN(numMin) && curr <= numMin + 1e-5) return;
    commitValue(curr - numStep * t);
  }

  function getResetTarget() {
    return defaultValue !== undefined
      ? Number(defaultValue)
      : numMin <= 0 && numMax >= 0
        ? 0
        : numMin;
  }

  function handleReset() {
    if (disabled) return;
    triggerHapticPulse(HAPTIC_RESET);
    commitValue(snapValue(getResetTarget(), numMin, numMax, numStep));
  }

  function handlePointerDownContainer(e) {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (containerEl && document.activeElement !== containerEl) {
      containerEl.focus();
    }
  }

  $effect(() => {
    const track = trackEl;
    const container = containerEl;
    const isVert = vertical;
    if (!track || !container) return;

    let pointerDown = false;
    let dragging = false;
    let movedDuringPointer = false;
    let startPos = 0;
    let startPct = 0;
    let trackSpan = 0;
    let activePointerId = null;
    let lastDetent = -1;
    let rafId = null;
    let pendingPos = 0;
    let lastTapTime = 0;
    let lastTapPos = 0;
    let lastTouchResetTs = 0;

    const getEventPos = (e) => (isVert ? e.clientY : e.clientX);

    // 1:1 physical ruler drag:
    // Horizontal: pulling track left increases value.
    // Vertical (max at top, min at bottom): pulling track down increases value.
    const getDragPercent = (pos) => {
      if (!(trackSpan > 0)) return null;
      const delta = pos - startPos;
      const nextPct = isVert
        ? startPct + (delta / trackSpan) * 100
        : startPct - (delta / trackSpan) * 100;
      return clamp(nextPct, 0, 100);
    };

    const getDetentIndex = (pct) => {
      const range = numMax - numMin;
      const totalSteps = numStep > 0 && range > 0 ? Math.round(range / numStep) : 24;
      const detents = totalSteps > 0 && totalSteps <= 24 ? totalSteps : 24;
      return Math.round((pct / 100) * detents);
    };

    const fireDetentHaptic = (pos) => {
      const pct = getDragPercent(pos);
      if (pct === null) return;
      const detent = getDetentIndex(pct);
      if (detent !== lastDetent) {
        lastDetent = detent;
        triggerHapticPulse(HAPTIC_TICK, 0);
      }
    };

    const cancelPendingFrame = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const endDrag = () => {
      pointerDown = false;
      dragging = false;
      cancelPendingFrame();
      if (activePointerId !== null) {
        const id = activePointerId;
        activePointerId = null;
        try {
          if (track.hasPointerCapture?.(id)) track.releasePointerCapture(id);
        } catch {
          // ignore
        }
      }
    };

    const applyPos = (pos) => {
      const pct = getDragPercent(pos);
      if (pct === null) return;
      commitValue(percentToValue(pct, numMin, numMax, numStep));
    };

    const onPointerDown = (e) => {
      if (disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      triggerHapticPulse(HAPTIC_TAP);
      const rect = track.getBoundingClientRect();
      trackSpan = isVert ? rect.height : rect.width;
      startPos = getEventPos(e);
      startPct = valueToPercent(latestValue, numMin, numMax);
      lastDetent = getDetentIndex(startPct);
      movedDuringPointer = false;
      activePointerId = e.pointerId;
      pointerDown = true;

      dragging = true;
      try {
        track.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore
      }
    };

    const onPointerMove = (e) => {
      if (!pointerDown || activePointerId !== e.pointerId) return;

      const pos = getEventPos(e);
      if (Math.abs(pos - startPos) >= 6) {
        movedDuringPointer = true;
      }

      if (!dragging) return;

      pendingPos = pos;
      fireDetentHaptic(pos);

      if (rafId !== null) return;

      rafId = requestAnimationFrame(() => {
        rafId = null;
        applyPos(pendingPos);
      });
    };

    const onTouchMove = (e) => {
      if (disabled || !dragging || !e.touches?.length) return;
      fireDetentHaptic(isVert ? e.touches[0].clientY : e.touches[0].clientX);
    };

    const onPointerUp = (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      const isTouchTap = e.pointerType === 'touch' && !movedDuringPointer;
      const pos = getEventPos(e);

      if (pointerDown && dragging && movedDuringPointer) {
        applyPos(pos);
      }
      endDrag();

      if (isTouchTap) {
        const now = performance.now();
        if (now - lastTapTime <= 300 && Math.abs(pos - lastTapPos) <= 20) {
          lastTapTime = 0;
          lastTouchResetTs = now;
          handleReset();
        } else {
          lastTapTime = now;
          lastTapPos = pos;
        }
      } else if (e.pointerType === 'touch') {
        lastTapTime = 0;
      }
    };

    const onPointerCancel = (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endDrag();
    };

    const onLostPointerCapture = (e) => {
      if (e.pointerId !== activePointerId) return;
      activePointerId = null;
      pointerDown = false;
      dragging = false;
      cancelPendingFrame();
    };

    const onWheel = (e) => {
      if (!isSelected || disabled) return;
      e.preventDefault();
      commitValue((current) => current + (e.deltaY > 0 ? -numStep : numStep));
    };

    const onKey = (e) => {
      if (!isSelected || disabled) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        stepDown();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        stepUp();
      } else if (e.key === 'Home') {
        e.preventDefault();
        commitValue(numMin);
      } else if (e.key === 'End') {
        e.preventDefault();
        commitValue(numMax);
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleReset();
      }
    };

    const onDblClick = () => {
      if (disabled) return;
      if (performance.now() - lastTouchResetTs < 500) return;
      handleReset();
    };

    track.addEventListener('pointerdown', onPointerDown);
    track.addEventListener('dblclick', onDblClick);
    track.addEventListener('touchmove', onTouchMove, { passive: true });
    track.addEventListener('lostpointercapture', onLostPointerCapture);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('keydown', onKey);

    return () => {
      endDrag();
      track.removeEventListener('pointerdown', onPointerDown);
      track.removeEventListener('dblclick', onDblClick);
      track.removeEventListener('touchmove', onTouchMove);
      track.removeEventListener('lostpointercapture', onLostPointerCapture);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('keydown', onKey);
    };
  });
</script>

<div
  bind:this={containerEl}
  class={['root', vertical && 'vertical', isSelected && 'selected', disabled && 'disabled']}
  role="slider"
  aria-label={resolvedAriaLabel}
  aria-orientation={vertical ? 'vertical' : 'horizontal'}
  aria-valuemin={numMin}
  aria-valuemax={numMax}
  aria-valuenow={numValue}
  aria-disabled={disabled || undefined}
  tabindex={disabled ? -1 : 0}
  onpointerdown={handlePointerDownContainer}
>
  <div bind:this={trackEl} class="track">
    <div
      class="ruler"
      style:transform={vertical
        ? `translateY(${-(100 - thumbPct)}%)`
        : `translateX(${-thumbPct}%)`}
    >
      <div class="ticks" aria-hidden="true">
        {#each ticks as pct, idx (idx)}
          <div
            class="tick"
            style:left={vertical ? undefined : `${pct}%`}
            style:top={vertical ? `${100 - pct}%` : undefined}
          ></div>
        {/each}
      </div>
      {#if defaultThumbPct !== null}
        <div
          class="default-marker"
          style:left={vertical ? undefined : `${defaultThumbPct}%`}
          style:top={vertical ? `${100 - defaultThumbPct}%` : undefined}
        ></div>
      {/if}
    </div>
    <div class={['thumb', isModified && 'modified']}></div>
  </div>
</div>

<style>
  .root {
    width: 100%;
    height: 1.875rem;
    display: flex;
    align-items: center;
  }

  .track {
    position: relative;
    width: 100%;
    height: 1.875rem;
    cursor: grab;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    -webkit-mask-image: linear-gradient(
      to right,
      transparent 0%,
      black 10%,
      black 90%,
      transparent 100%
    );
    mask-image: linear-gradient(
      to right,
      transparent 0%,
      black 10%,
      black 90%,
      transparent 100%
    );
  }

  .track:active {
    cursor: grabbing;
  }

  .ruler {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 100%;
    border-left: 1px solid var(--color-text);
    border-right: 1px solid var(--color-text);
    will-change: transform;
    pointer-events: none;
  }

  .ticks {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .tick {
    position: absolute;
    top: 0;
    bottom: 0;
    transform: translateX(-50%);
    width: 1px;
    background-color: var(--color-text);
    opacity: 0.4;
    pointer-events: none;
  }

  .default-marker {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    transform: translateX(-50%);
    background-color: var(--color-text);
    opacity: 0.85;
    pointer-events: none;
  }

  .thumb {
    position: absolute;
    left: 50%;
    top: 50%;
    height: 1.875rem;
    width: 2px;
    transform: translate(-50%, -50%);
    background-color: var(--color-text);
    pointer-events: none;
    z-index: 2;
  }

  .thumb.modified {
    background-color: var(--color-modified);
  }

  .root:focus {
    outline: none;
  }

  .root:focus-visible {
    outline: 1px solid var(--color-text);
    outline-offset: 4px;
  }

  .root.disabled {
    opacity: 0.5;
    pointer-events: none;
    cursor: not-allowed;
  }

  .root.disabled .track {
    cursor: not-allowed;
  }

  /* Vertical dial ruler mode (desktop aside) */
  .root.vertical {
    width: 2.5rem;
    height: 100%;
    min-height: 11rem;
    max-height: 17rem;
    justify-content: center;
  }

  .root.vertical .track {
    width: 2.5rem;
    height: 100%;
    -webkit-mask-image: linear-gradient(
      to bottom,
      transparent 0%,
      black 10%,
      black 90%,
      transparent 100%
    );
    mask-image: linear-gradient(
      to bottom,
      transparent 0%,
      black 10%,
      black 90%,
      transparent 100%
    );
  }

  .root.vertical .ruler {
    top: 50%;
    bottom: auto;
    left: 0;
    right: 0;
    width: 100%;
    height: 100%;
    border-left: none;
    border-right: none;
    border-top: 1px solid var(--color-text);
    border-bottom: 1px solid var(--color-text);
  }

  .root.vertical .tick {
    left: 0;
    right: 0;
    bottom: auto;
    width: 100%;
    height: 1px;
    transform: translateY(-50%);
  }

  .root.vertical .default-marker {
    left: 0;
    right: 0;
    bottom: auto;
    width: 100%;
    height: 1px;
    transform: translateY(-50%);
  }

  .root.vertical .thumb {
    width: 2.5rem;
    height: 2px;
  }
</style>
