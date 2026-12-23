<script>
  import { ditherState, DITHER_METHOD } from '../../state/settings.svelte.js';
  import { getDitherPreview } from '../../utils/ditherGradientPreview.js';
  import { triggerHapticPulse, HAPTIC_TAP } from '../../utils/haptics.js';

  const DITHER_METHODS = [
    { id: DITHER_METHOD.ONLY_PALETTE, label: 'DISABLED' },
    { id: DITHER_METHOD.FLOYD_STEINBERG, label: 'F-S' },
    { id: DITHER_METHOD.ORDERED_BAYER, label: 'BAYER' },
    { id: DITHER_METHOD.ATKINSON, label: 'ATKINSON' },
    { id: DITHER_METHOD.JJN, label: 'J-J-N' },
    { id: DITHER_METHOD.STUCKI, label: 'STUCKI' },
    { id: DITHER_METHOD.BURKES, label: 'BURKES' },
    { id: DITHER_METHOD.SIERRA, label: 'SIERRA' },
    { id: DITHER_METHOD.RANDOM, label: 'RANDOM' },
  ];

  let itemEls = [];
  let hasMountedScroll = false;

  const filterItems = $derived(
    DITHER_METHODS.map((item) => ({
      ...item,
      isSelected: ditherState.method === item.id,
      previewSrc: getDitherPreview(item.id),
    }))
  );

  $effect(() => {
    const idx = DITHER_METHODS.findIndex((item) => item.id === ditherState.method);
    const el = itemEls[idx];
    if (el) {
      el.scrollIntoView({
        behavior: hasMountedScroll ? 'smooth' : 'instant',
        inline: 'center',
        block: 'nearest',
      });
      hasMountedScroll = true;
    }
  });

  function handleSelectMethod(id) {
    if (ditherState.method === id) return;
    triggerHapticPulse(HAPTIC_TAP);
    ditherState.selectMethod(id);
  }
</script>

<div class="root">
  <div class="carousel" role="radiogroup" aria-label="Dither filters">
    {#each filterItems as item, idx (item.id)}
      <button
        bind:this={itemEls[idx]}
        type="button"
        role="radio"
        aria-checked={item.isSelected}
        class={['filter-card', item.isSelected && 'filter-active']}
        onclick={() => handleSelectMethod(item.id)}
      >
        <span class="square-wrap">
          {#if item.previewSrc}
            <img
              src={item.previewSrc}
              alt=""
              class="square-img"
              decoding="async"
            />
          {/if}
        </span>
        <span class="filter-label">{item.label}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .root {
    display: flex;
    flex-direction: column;
    width: 100%;
    background-color: transparent;
    font-weight: 300;
  }

  .carousel {
    display: flex;
    align-items: stretch;
    gap: 0.65rem;
    padding: var(--space-3) var(--space-4) var(--space-3);
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
  }

  .carousel::-webkit-scrollbar {
    display: none;
  }

  .filter-card {
    flex-shrink: 0;
    width: 5.5rem;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0;
    padding: 0;
    border: 1px solid var(--color-border-subtle);
    background-color: #000000;
    color: var(--color-text-muted);
    opacity: 0.65;
    cursor: pointer;
    overflow: hidden;
    scroll-snap-align: center;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transition: opacity 0.15s ease, border-color 0.15s ease;
  }

  .filter-card.filter-active {
    opacity: 1;
    border: 2px solid var(--color-text);
  }

  .square-wrap {
    width: 100%;
    aspect-ratio: 1;
    display: block;
    background-color: #000000;
    overflow: hidden;
  }

  .square-img {
    width: 100%;
    height: 100%;
    display: block;
    image-rendering: pixelated;
    object-fit: cover;
  }

  .filter-label {
    width: 100%;
    text-align: left;
    font-size: 0.72rem;
    font-weight: 300;
    line-height: 1;
    letter-spacing: 0.05em;
    white-space: nowrap;
    padding: 0.42rem 0.45rem;
    background-color: #000000;
    color: var(--color-text-muted);
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .filter-active .filter-label {
    background-color: var(--color-text);
    color: #000000;
    font-weight: var(--font-weight-light);
  }

  /* Desktop sidebar: show all 9 filters in a clean 3x3 grid */
  @media (min-width: 860px) {
    .root {
      height: 100%;
      justify-content: center;
    }

    .carousel {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.65rem;
      padding: var(--space-4);
      overflow: visible;
      scroll-snap-type: none;
    }

    .filter-card {
      width: 100%;
    }
  }
</style>
