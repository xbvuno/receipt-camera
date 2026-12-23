<script>
  import { onMount } from 'svelte';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import { triggerHapticPulse, HAPTIC_RESET } from '../../utils/haptics.js';
  import Slider from './Slider.svelte';

  let {
    label = '',
    valueText = '',
    min = 0,
    max = 1,
    step = 0.01,
    value = 0,
    defaultValue = undefined,
    modified = false,
    disabled = false,
    onChange = undefined,
    onReset = undefined,
  } = $props();

  let isDesktop = $state(
    typeof window !== 'undefined' ? window.innerWidth >= 860 : false
  );

  onMount(() => {
    const mq = window.matchMedia('(min-width: 860px)');
    isDesktop = mq.matches;
    const onChangeMq = (ev) => {
      isDesktop = ev.matches;
    };
    mq.addEventListener?.('change', onChangeMq);
    return () => mq.removeEventListener?.('change', onChangeMq);
  });

  function handleReset() {
    if (disabled || !modified) return;
    triggerHapticPulse(HAPTIC_RESET);
    if (onReset) {
      onReset();
    } else if (defaultValue !== undefined) {
      onChange?.(defaultValue);
    }
  }
</script>

<div class="dial-row">
  <span class={['dial-val', modified && 'dial-val-mod']}>
    {valueText}
  </span>

  <div class="dial-slider">
    <Slider
      {label}
      {min}
      {max}
      {step}
      {value}
      {defaultValue}
      {onChange}
      vertical={isDesktop}
      isSelected={!disabled}
      {disabled}
    />
  </div>

  <button
    type="button"
    class={['dial-reset', !modified && 'dial-reset-idle']}
    disabled={disabled || !modified}
    aria-label={`Reset ${label.toLowerCase()}`}
    title={`Reset ${label.toLowerCase()}`}
    onclick={handleReset}
  >
    <RotateCcw size={15} strokeWidth={1.6} />
  </button>
</div>

<style>
  .dial-row {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .dial-val {
    width: 3.85rem;
    flex-shrink: 0;
    padding: 0.5rem 0.65rem;
    background-color: #000000;
    text-align: center;
    font-size: 0.78rem;
    font-weight: 300;
    line-height: 1;
    letter-spacing: 0.03em;
    font-variant-numeric: tabular-nums;
    color: var(--color-text-muted);
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
  }

  .dial-val-mod {
    color: var(--color-text);
  }

  .dial-slider {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
  }

  .dial-reset {
    width: 3.85rem;
    height: 2rem;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--color-text);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    transition: opacity 0.15s ease, transform 0.1s ease;
  }

  .dial-reset:active:not(:disabled) {
    transform: scale(0.88);
  }

  .dial-reset-idle {
    opacity: 0.22;
    cursor: default;
  }

  @media (min-width: 860px) {
    .dial-row {
      flex-direction: column;
      justify-content: center;
      gap: 1rem;
      height: 100%;
    }

    .dial-val {
      width: auto;
      min-width: 4.5rem;
      font-size: 0.88rem;
      border: 1px solid var(--color-border-subtle);
    }

    .dial-slider {
      flex: 1;
      width: auto;
      min-height: 11rem;
      max-height: 17rem;
      justify-content: center;
    }

    .dial-reset {
      width: 2.5rem;
      height: 2.5rem;
    }
  }
</style>
