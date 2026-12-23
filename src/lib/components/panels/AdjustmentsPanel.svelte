<script>
  import {
    adjustmentsState,
    ADJUSTMENT_CONTROLS,
    ditherState,
    DITHER_METHOD,
    DITHER_CONTROLS,
  } from '../../state/settings.svelte.js';
  import DialSliderRow from '../ui/DialSliderRow.svelte';
  import SwipeCarousel from '../ui/SwipeCarousel.svelte';

  let { disabled = false } = $props();

  const ADJUST_KEYS = ['gamma', 'blacks', 'whites', 'contrast'];

  function formatVal(val, decimals) {
    const clean = Math.abs(val) < 1e-6 ? 0 : val;
    if (decimals === 0) return String(Math.round(clean));
    return String(Number(clean.toFixed(decimals)));
  }

  let selectedKey = $state('gamma');

  const showDitherAmount = $derived(
    ditherState.enabled && ditherState.method !== DITHER_METHOD.ONLY_PALETTE
  );

  const entries = $derived.by(() => {
    const list = ADJUST_KEYS.map((key) => {
      const cfg = ADJUSTMENT_CONTROLS[key];
      const val = adjustmentsState[key];
      return {
        id: key,
        label: cfg.label,
        valueText: formatVal(val, cfg.decimals),
        modified: adjustmentsState.isKeyModified(key),
        min: cfg.min,
        max: cfg.max,
        step: cfg.step,
        value: val,
        defaultValue: cfg.default,
        onChange: (v) => adjustmentsState.set(key, v),
        onReset: () => adjustmentsState.resetKey(key),
      };
    });

    if (showDitherAmount) {
      const cfg = DITHER_CONTROLS.amount;
      list.push({
        id: 'dithering',
        label: 'DITHERING',
        valueText: formatVal(ditherState.amount, 2),
        modified: ditherState.isAmountModified,
        min: cfg.min,
        max: cfg.max,
        step: cfg.step,
        value: ditherState.amount,
        defaultValue: cfg.default,
        onChange: (v) => ditherState.setAmount(v),
        onReset: () => ditherState.resetAmount(),
      });
    }

    return list;
  });

  const activeEntry = $derived(
    entries.find((item) => item.id === selectedKey) || entries[0]
  );

  const activeKey = $derived(activeEntry.id);

  const carouselItems = $derived(
    entries.map((item) => ({
      id: item.id,
      label: item.label,
      modified: item.modified,
    }))
  );
</script>

<div class="root">
  <div class="slider-wrap">
    {#key activeKey}
      <DialSliderRow
        label={activeEntry.label}
        valueText={activeEntry.valueText}
        min={activeEntry.min}
        max={activeEntry.max}
        step={activeEntry.step}
        value={activeEntry.value}
        defaultValue={activeEntry.defaultValue}
        modified={activeEntry.modified}
        onChange={activeEntry.onChange}
        onReset={activeEntry.onReset}
        {disabled}
      />
    {/key}
  </div>

  <SwipeCarousel
    variant="pill"
    items={carouselItems}
    activeId={activeKey}
    highlighted={true}
    ariaLabel="Adjustment controls"
    class="sub-nav"
    onSelect={(id) => {
      selectedKey = id;
    }}
    onLongPressActive={(key) => {
      entries.find((item) => item.id === key)?.onReset();
    }}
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

  .slider-wrap {
    min-height: 3.35rem;
    padding: var(--space-3) var(--space-3) var(--space-2);
    background-color: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  @media (min-width: 860px) {
    .root {
      height: 100%;
    }

    .root :global(.sub-nav) {
      order: -1;
      border-bottom: 1px solid var(--color-border-subtle);
    }

    .slider-wrap {
      flex: 1;
      min-height: 0;
      padding: var(--space-5) var(--space-4);
    }
  }
</style>
