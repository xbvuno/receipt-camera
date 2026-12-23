<script>
  import { triggerHapticPulse, HAPTIC_TAP, HAPTIC_RESET } from '../../utils/haptics.js';

  const LONG_PRESS_MS = 450;
  const SWIPE_THRESHOLD_PX = 20;
  const DRAG_START_PX = 6;

  let {
    items = [],
    activeId,
    highlighted = false,
    variant = 'nav',
    ariaLabel = '',
    onSelect,
    onLongPressActive,
    class: className = '',
  } = $props();

  let dragOffset = $state(0);
  let isDragging = $state(false);

  let longPressTimer = null;
  let swipedTimer = null;
  let longPressedTimer = null;

  const swipe = {
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    dragging: false,
    swiped: false,
    longPressed: false,
  };

  const activeIndex = $derived(
    Math.max(
      0,
      items.findIndex((item) => item.id === activeId)
    )
  );

  const maxDragPx = $derived(variant === 'pill' ? 120 : 96);

  const renderedItems = $derived(
    items.map((item) => {
      const isCentered = item.id === activeId;
      const isActive = isCentered && highlighted;
      const canLongPress = Boolean(onLongPressActive && isCentered && item.modified);
      return {
        item,
        isCentered,
        isActive,
        canLongPress,
      };
    })
  );

  function clearLongPress() {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function clearLongPressedTimer() {
    if (longPressedTimer !== null) {
      clearTimeout(longPressedTimer);
      longPressedTimer = null;
    }
  }

  function detachWindowListeners() {
    window.removeEventListener('pointermove', handleWindowPointerMove);
    window.removeEventListener('pointerup', handleWindowPointerEnd);
    window.removeEventListener('pointercancel', handleWindowPointerEnd);
  }

  $effect(() => {
    return () => {
      detachWindowListeners();
      clearLongPress();
      clearLongPressedTimer();
      if (swipedTimer !== null) clearTimeout(swipedTimer);
    };
  });

  function handleBarPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (variant === 'nav' && window.matchMedia('(min-width: 860px)').matches) return;
    clearLongPressedTimer();
    swipe.pointerId = e.pointerId;
    swipe.startX = e.clientX;
    swipe.startY = e.clientY;
    swipe.lastX = e.clientX;
    swipe.dragging = false;
    swipe.swiped = false;
    swipe.longPressed = false;

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
  }

  function handleWindowPointerMove(e) {
    if (swipe.pointerId !== e.pointerId) return;
    swipe.lastX = e.clientX;
    const dx = e.clientX - swipe.startX;
    const dy = e.clientY - swipe.startY;

    if (Math.abs(dx) > DRAG_START_PX || Math.abs(dy) > DRAG_START_PX) {
      clearLongPress();
    }

    if (!swipe.dragging && Math.abs(dx) > DRAG_START_PX && Math.abs(dx) >= Math.abs(dy)) {
      swipe.dragging = true;
      isDragging = true;
    }

    if (swipe.dragging) {
      dragOffset = Math.max(-maxDragPx, Math.min(maxDragPx, dx));
    }
  }

  function handleWindowPointerEnd(e) {
    if (swipe.pointerId !== e.pointerId) return;
    detachWindowListeners();
    clearLongPress();

    if (swipe.longPressed) {
      clearLongPressedTimer();
      if (e.type === 'pointercancel') {
        swipe.longPressed = false;
      } else {
        longPressedTimer = setTimeout(() => {
          swipe.longPressed = false;
          longPressedTimer = null;
        }, 60);
      }
    }

    const dx = (Number.isFinite(e.clientX) ? e.clientX : swipe.lastX) - swipe.startX;
    const wasDragging = swipe.dragging;

    swipe.pointerId = null;
    swipe.dragging = false;
    isDragging = false;
    dragOffset = 0;

    if (wasDragging && Math.abs(dx) >= SWIPE_THRESHOLD_PX && items.length > 0) {
      swipe.swiped = true;
      const nextIdx =
        dx < 0
          ? Math.min(items.length - 1, activeIndex + 1)
          : Math.max(0, activeIndex - 1);

      if (nextIdx !== activeIndex) {
        triggerHapticPulse(HAPTIC_TAP);
        onSelect?.(items[nextIdx].id, { viaSwipe: true });
      }

      if (swipedTimer !== null) clearTimeout(swipedTimer);
      swipedTimer = setTimeout(() => {
        swipe.swiped = false;
        swipedTimer = null;
      }, 120);
    }
  }

  function handleItemPointerDown(e, item) {
    clearLongPress();
    if (!onLongPressActive) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (item.id !== activeId || !item.modified) return;

    const targetId = item.id;
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      swipe.longPressed = true;
      triggerHapticPulse(HAPTIC_RESET);
      onLongPressActive(targetId);
    }, LONG_PRESS_MS);
  }

  function handleItemClick(item) {
    if (swipe.swiped || swipe.longPressed) return;
    if (variant === 'nav' || item.id !== activeId) {
      triggerHapticPulse(HAPTIC_TAP);
    }
    onSelect?.(item.id, { viaSwipe: false });
  }

  function handleKeyDown(e) {
    if (items.length === 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') {
      nextIdx = (activeIndex + 1) % items.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (activeIndex - 1 + items.length) % items.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = items.length - 1;
    } else {
      return;
    }

    e.preventDefault();
    if (nextIdx !== activeIndex) {
      triggerHapticPulse(HAPTIC_TAP);
      onSelect?.(items[nextIdx].id, { viaSwipe: false });
    }
    const tabs = e.currentTarget.querySelectorAll('[role="tab"]');
    tabs[nextIdx]?.focus();
  }
</script>

<div
  class={['bar', variant, className]}
  role="tablist"
  tabindex="-1"
  aria-label={ariaLabel}
  onpointerdown={handleBarPointerDown}
  onkeydown={handleKeyDown}
>
  <div
    class={['track', isDragging && 'dragging']}
    style:transform={`translateX(calc(${-(activeIndex + 0.5)} * var(--slot-w) + ${dragOffset}px))`}
  >
    {#each renderedItems as entry, idx (entry.item.id)}
      <button
        type="button"
        role="tab"
        tabindex={idx === activeIndex ? 0 : -1}
        aria-selected={entry.isActive}
        title={entry.canLongPress ? 'Hold to reset' : variant === 'pill' ? entry.item.label : undefined}
        class={['item-btn', entry.isCentered && 'centered', entry.isActive && 'active']}
        onpointerdown={(e) => handleItemPointerDown(e, entry.item)}
        onpointerup={clearLongPress}
        onpointerleave={clearLongPress}
        onpointercancel={clearLongPress}
        oncontextmenu={(e) => e.preventDefault()}
        onclick={() => handleItemClick(entry.item)}
      >
        <span class="item-label">
          <span class="item-text">{entry.item.label}</span>{#if entry.item.modified}<span class="mod-dot" aria-hidden="true"></span>{/if}
        </span>
      </button>
    {/each}
  </div>
</div>

<style>
  .bar {
    position: relative;
    border: none;
    background-color: #000000;
    overflow: hidden;
    touch-action: none;
    flex-shrink: 0;
    font-weight: 300;
  }

  .bar.nav {
    --slot-w: 6.25rem;
    height: 2.75rem;
    background-color: #000000;
  }

  .bar.pill {
    --slot-w: 8.5rem;
    height: 3.1rem;
    background-color: transparent;
  }

  .track {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    display: flex;
    align-items: center;
    will-change: transform;
    transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .track.dragging {
    transition: none;
  }

  .item-btn {
    width: var(--slot-w);
    height: 100%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    opacity: 0.65;
    font-weight: 300;
    cursor: pointer;
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transition: color 0.15s ease, opacity 0.15s ease;
  }

  .item-btn.centered {
    color: var(--color-text);
    opacity: 0.95;
  }

  .bar.nav .item-btn.active {
    color: var(--color-modified);
    opacity: 1;
  }

  .item-label {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.3rem;
    line-height: 1;
  }

  .bar.nav .item-label {
    font-size: 0.875rem;
    letter-spacing: 0.08em;
    padding: 0.5rem 0.9rem;
  }

  .bar.pill .item-btn.active {
    opacity: 1;
  }

  .bar.pill .item-label {
    font-size: 0.82rem;
    letter-spacing: 0.06em;
    padding: 0.5rem 0.9rem;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .bar.pill .item-btn.active .item-label {
    background-color: var(--color-text);
    color: #000000;
    font-weight: var(--font-weight-light);
  }

  .item-text {
    display: inline-flex;
    align-items: center;
  }

  .mod-dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background-color: var(--color-modified);
    flex-shrink: 0;
    pointer-events: none;
  }

  /* Desktop aside (>= 860px): show all main nav tabs unclipped and keep pill sub-nav crisp */
  @media (min-width: 860px) {
    .bar.nav .track {
      position: static;
      width: 100%;
      height: 100%;
      justify-content: space-evenly;
      transform: none !important;
      transition: none;
    }

    .bar.nav .item-btn {
      width: auto;
      flex: 1 1 0;
    }

    .bar.nav .item-label {
      padding: 0.5rem 0.45rem;
    }

    .bar.pill {
      --slot-w: 7.5rem;
      -webkit-mask-image: linear-gradient(
        to right,
        transparent 0%,
        black 6%,
        black 94%,
        transparent 100%
      );
      mask-image: linear-gradient(
        to right,
        transparent 0%,
        black 6%,
        black 94%,
        transparent 100%
      );
    }
  }
</style>
