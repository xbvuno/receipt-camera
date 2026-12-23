<script>
  import { triggerHapticPulse, HAPTIC_TAP } from '../../utils/haptics.js';

  let {
    variant = 'default',
    active = false,
    type = 'button',
    class: className = '',
    el = $bindable(),
    onpointerdown,
    onclick,
    children,
    ...rest
  } = $props();

  function handlePointerDown(e) {
    if (!rest.disabled) {
      triggerHapticPulse(HAPTIC_TAP);
    }
    onpointerdown?.(e);
  }
</script>

<button
  bind:this={el}
  {type}
  class={['btn', active && 'active', variant === 'danger' && 'danger', className]}
  data-selected={active ? 'true' : undefined}
  onpointerdown={handlePointerDown}
  {onclick}
  {...rest}
>
  {@render children?.()}
</button>

<style>
  .btn {
    border: 1px solid transparent;
    background: var(--color-surface);
    color: var(--color-text-muted);
    padding: var(--space-2) var(--space-3);
    font-size: var(--text-sm);
    font-weight: 300;
    letter-spacing: 0.04em;
    line-height: 1.2;
    white-space: nowrap;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }

  .btn.active {
    background: var(--color-text);
    color: #000000;
    font-weight: var(--font-weight-light);
    border-color: transparent;
  }

  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .danger {
    border-color: var(--color-danger);
    color: var(--color-danger);
  }
</style>
