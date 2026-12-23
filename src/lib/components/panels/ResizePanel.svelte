<script>
  import { tick } from 'svelte';
  import {
    resizeState,
    ASPECT_RATIOS,
    WIDTH_MIN,
    WIDTH_MAX,
    SCALE_CONFIG,
  } from '../../state/settings.svelte.js';
  import { triggerHapticPulse, HAPTIC_TAP } from '../../utils/haptics.js';
  import SwipeCarousel from '../ui/SwipeCarousel.svelte';
  import DialSliderRow from '../ui/DialSliderRow.svelte';
  import TextInput from '../ui/TextInput.svelte';

  let { disabled = false } = $props();

  const WIDTH_PRESETS = [256, 384, 576, 800];

  let activeKey = $state('ratio');
  let customRequested = $state(false);
  let draftWidth = $state(String(resizeState.width));
  let customInputEl = $state();

  const isPresetWidth = $derived(WIDTH_PRESETS.includes(resizeState.width));
  const isCustomWidth = $derived(customRequested || !isPresetWidth);

  $effect(() => {
    const next = String(resizeState.width);
    if (document.activeElement !== customInputEl) {
      draftWidth = next;
    }
  });

  const carouselItems = $derived([
    { id: 'ratio', label: 'RATIO', modified: resizeState.isKeyModified('ratio') },
    { id: 'width', label: 'WIDTH', modified: resizeState.isKeyModified('width') },
    { id: 'scale', label: 'SCALE', modified: resizeState.isKeyModified('scale') },
  ]);

  function handleSelectRatio(id) {
    if (disabled || resizeState.ratio === id) return;
    triggerHapticPulse(HAPTIC_TAP);
    resizeState.setRatio(id);
  }

  function handleSelectPresetWidth(preset) {
    if (disabled) return;
    customRequested = false;
    if (resizeState.width === preset) return;
    triggerHapticPulse(HAPTIC_TAP);
    resizeState.setWidth(preset);
  }

  async function handleSelectCustomWidth() {
    if (disabled) return;
    triggerHapticPulse(HAPTIC_TAP);
    customRequested = true;
    draftWidth = String(resizeState.width);
    await tick();
    customInputEl?.focus();
    customInputEl?.select?.();
  }

  function commitWidth() {
    const parsed = parseInt(draftWidth, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, parsed));
      resizeState.setWidth(clamped);
      draftWidth = String(clamped);
      if (WIDTH_PRESETS.includes(clamped)) {
        customRequested = false;
      }
    } else {
      draftWidth = String(resizeState.width);
    }
  }

  function handleWidthInput(e) {
    const val = e.currentTarget.value;
    const parsed = parseInt(val, 10);
    if (Number.isFinite(parsed) && parsed >= WIDTH_MIN && parsed <= WIDTH_MAX) {
      resizeState.setWidth(parsed);
    }
  }

  function handleWidthKeyDown(e) {
    if (e.key === 'Enter') {
      commitWidth();
      e.currentTarget.blur();
    }
  }

  function handleResetKey(key) {
    if (key === 'width') {
      customRequested = false;
    }
    resizeState.resetKey(key);
  }
</script>

<div class="root">
  {#if activeKey === 'width' && isCustomWidth}
    <div class="custom-row">
      <div class="custom-input-wrap">
        <TextInput
          bind:el={customInputEl}
          id="resize-width-input"
          type="number"
          inputmode="numeric"
          min={WIDTH_MIN}
          max={WIDTH_MAX}
          bind:value={draftWidth}
          suffix="PX"
          aria-label="Custom width in pixels"
          {disabled}
          oninput={handleWidthInput}
          onblur={commitWidth}
          onkeydown={handleWidthKeyDown}
        />
      </div>
    </div>
  {/if}

  {#if activeKey === 'ratio'}
    <div class="control-slot">
      <div class="options-row" role="radiogroup" aria-label="Photo aspect ratio">
        {#each ASPECT_RATIOS as r (r.id)}
          <button
            type="button"
            role="radio"
            aria-checked={resizeState.ratio === r.id}
            {disabled}
            class={['opt-btn', resizeState.ratio === r.id && 'opt-active']}
            onclick={() => handleSelectRatio(r.id)}
          >
            {r.label}
          </button>
        {/each}
      </div>
    </div>
  {:else if activeKey === 'width'}
    <div class="control-slot">
      <div class="options-row" role="radiogroup" aria-label="Target width presets">
        {#each WIDTH_PRESETS as preset (preset)}
          <button
            type="button"
            role="radio"
            aria-checked={!isCustomWidth && resizeState.width === preset}
            {disabled}
            class={['opt-btn', !isCustomWidth && resizeState.width === preset && 'opt-active']}
            onclick={() => handleSelectPresetWidth(preset)}
          >
            {preset}
          </button>
        {/each}
        <button
          type="button"
          role="radio"
          aria-checked={isCustomWidth}
          {disabled}
          class={['opt-btn', isCustomWidth && 'opt-active']}
          onclick={handleSelectCustomWidth}
        >
          CUSTOM
        </button>
      </div>
    </div>
  {:else if activeKey === 'scale'}
    <div class="control-slot control-slot-slider">
      <DialSliderRow
        label="SCALE"
        valueText={String(resizeState.scale)}
        min={SCALE_CONFIG.min}
        max={SCALE_CONFIG.max}
        step={SCALE_CONFIG.step}
        value={resizeState.scale}
        defaultValue={SCALE_CONFIG.default}
        modified={resizeState.isKeyModified('scale')}
        onChange={(v) => resizeState.setScale(v)}
        onReset={() => resizeState.resetKey('scale')}
        {disabled}
      />
    </div>
  {/if}

  <SwipeCarousel
    variant="pill"
    items={carouselItems}
    activeId={activeKey}
    highlighted={true}
    ariaLabel="Resize controls"
    class="sub-nav"
    onSelect={(id) => {
      activeKey = id;
    }}
    onLongPressActive={handleResetKey}
  />
</div>

<style>
  .root {
    display: flex;
    flex-direction: column;
    width: 100%;
    background-color: transparent;
    font-weight: 300;
  }

  .custom-row {
    display: flex;
    justify-content: center;
    padding: var(--space-3) var(--space-5) var(--space-1);
    background-color: transparent;
  }

  .custom-input-wrap {
    width: 100%;
    max-width: 14rem;
  }

  .custom-input-wrap :global(.field) {
    background-color: #000000;
    border: 1px solid var(--color-border-subtle);
  }

  .custom-input-wrap :global(.field:focus-within) {
    border-color: var(--color-border-focus);
  }

  .control-slot {
    min-height: 3.35rem;
    padding: var(--space-3) var(--space-4) var(--space-2);
    background-color: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .control-slot-slider {
    padding-left: var(--space-3);
    padding-right: var(--space-3);
  }

  .options-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .options-row::-webkit-scrollbar {
    display: none;
  }

  .opt-btn {
    flex-shrink: 0;
    min-height: 2.1rem;
    padding: 0.35rem 0.65rem;
    border: none;
    background-color: transparent;
    color: var(--color-text-muted);
    font-size: 0.78rem;
    font-weight: 300;
    letter-spacing: 0.05em;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    transition: background-color 0.12s ease, color 0.12s ease;
  }

  .opt-btn.opt-active {
    background-color: var(--color-text);
    color: #000000;
    font-weight: var(--font-weight-light);
  }

  @media (min-width: 860px) {
    .root {
      height: 100%;
    }

    .root :global(.sub-nav) {
      order: -1;
      border-bottom: 1px solid var(--color-border-subtle);
    }

    .control-slot {
      flex: 1;
      min-height: 0;
      padding: var(--space-5) var(--space-4);
    }

    .root:has(.custom-row) .control-slot {
      flex: 1;
      flex-direction: column;
      justify-content: flex-end;
      padding-bottom: var(--space-3);
    }

    .custom-row {
      order: 2;
      flex: 1;
      align-items: flex-start;
      padding: var(--space-2) var(--space-4) var(--space-4);
    }

    .options-row {
      flex-direction: column;
      align-items: stretch;
      max-width: 14rem;
      gap: 0.45rem;
      overflow: visible;
    }

    .opt-btn {
      width: 100%;
      min-height: 2.4rem;
      padding: 0.5rem 0.9rem;
    }
  }
</style>
