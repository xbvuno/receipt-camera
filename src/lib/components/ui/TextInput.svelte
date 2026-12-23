<script>
  let {
    type = 'text',
    spellcheck = false,
    suffix = undefined,
    value = $bindable(),
    class: className = '',
    el = $bindable(),
    oninput,
    ...rest
  } = $props();

  function handleInput(e) {
    value = e.currentTarget.value;
    oninput?.(e);
  }
</script>

{#if suffix}
  <div class="field">
    <input
      bind:this={el}
      {type}
      {spellcheck}
      {value}
      class={['input', className]}
      oninput={handleInput}
      {...rest}
    />
    <span class="suffix" aria-hidden="true">{suffix}</span>
  </div>
{:else}
  <input
    bind:this={el}
    {type}
    {spellcheck}
    {value}
    class={['input', className]}
    oninput={handleInput}
    {...rest}
  />
{/if}

<style>
  .input {
    width: 100%;
    min-width: 0;
    font-size: var(--text-sm);
    font-weight: 300;
    line-height: 1.2;
    letter-spacing: 0.03em;
    padding: var(--space-2) var(--space-3);
    outline: none;
  }

  .field {
    display: flex;
    align-items: center;
    background-color: var(--color-surface);
    border: 1px solid transparent;
    transition: background-color 0.2s, border-color 0.2s;
  }

  .field:focus-within {
    border-color: var(--color-border-focus);
    background-color: var(--color-surface);
  }

  .field .input {
    flex: 1;
    padding-right: var(--space-1);
    background-color: transparent;
    border: none;
  }

  .field .input:hover,
  .field .input:focus,
  .field .input:focus-visible {
    background-color: transparent;
    border: none;
  }

  .suffix {
    padding-right: var(--space-3);
    font-size: var(--text-sm);
    font-weight: 300;
    line-height: 1.2;
    letter-spacing: 0.03em;
    color: var(--color-text-muted);
    flex-shrink: 0;
    user-select: none;
    pointer-events: none;
  }
</style>
