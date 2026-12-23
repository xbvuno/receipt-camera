<script>
  import Camera from '@lucide/svelte/icons/camera';
  import FlipHorizontal2 from '@lucide/svelte/icons/flip-horizontal-2';
  import FlipVertical2 from '@lucide/svelte/icons/flip-vertical-2';
  import { mediaSession, CAMERA_FPS_OPTIONS } from '../../state/mediaSession.svelte.js';
  import { triggerHapticPulse, HAPTIC_TAP } from '../../utils/haptics.js';
  import DialSliderRow from '../ui/DialSliderRow.svelte';
  import SwipeCarousel from '../ui/SwipeCarousel.svelte';
  import Button from '../ui/Button.svelte';

  let { disabled = false } = $props();

  const MODE_LABELS = {
    continuous: 'AUTO',
    'single-shot': 'SINGLE',
    manual: 'MANUAL',
    none: 'NONE',
  };

  function toModeLabel(v) {
    return MODE_LABELS[v] || String(v ?? '').toUpperCase();
  }

  function formatRangeVal(val, step) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '';
    const clean = Math.abs(num) < 1e-6 ? 0 : num;
    const s = Number(step);
    const decimals = s >= 1 ? 0 : s >= 0.1 ? 1 : 2;
    return String(Number(clean.toFixed(decimals)));
  }

  let selectedKey = $state('lens');
  let activeManualExpParam = $state('iso');

  const isActiveCamera = $derived(
    mediaSession.isCameraMode && mediaSession.cameraStatus === 'active'
  );
  const caps = $derived(mediaSession.capabilities || {});
  const controls = $derived(mediaSession.cameraControls || {});
  const defaults = $derived(mediaSession.cameraControlDefaults || {});

  const manualExpParams = $derived.by(() => {
    const params = [];
    if (caps.iso) {
      const cap = caps.iso;
      const val = controls.iso ?? defaults.iso ?? cap.min;
      params.push({
        id: 'iso',
        label: 'ISO',
        valueText: formatRangeVal(val, cap.step),
        modified: mediaSession.isCameraControlModified('iso'),
        min: cap.min,
        max: cap.max,
        step: cap.step,
        value: val,
        defaultValue: defaults.iso ?? cap.min,
      });
    }
    if (caps.exposureTime) {
      const cap = caps.exposureTime;
      const val = controls.exposureTime ?? defaults.exposureTime ?? cap.min;
      params.push({
        id: 'exposureTime',
        label: 'SHUTTER',
        valueText: formatRangeVal(val, cap.step),
        modified: mediaSession.isCameraControlModified('exposureTime'),
        min: cap.min,
        max: cap.max,
        step: cap.step,
        value: val,
        defaultValue: defaults.exposureTime ?? cap.min,
      });
    }
    return params;
  });

  const activeManualExp = $derived(
    manualExpParams.find((p) => p.id === activeManualExpParam) ||
      manualExpParams[0] ||
      null
  );

  const cameraEntries = $derived.by(() => {
    const list = [];

    const addSlider = (id, label) => {
      const cap = caps[id];
      if (!cap) return;
      const val = controls[id] ?? defaults[id] ?? cap.min;
      const def = defaults[id] ?? cap.min;
      list.push({
        id,
        kind: 'slider',
        label,
        valueText: formatRangeVal(val, cap.step),
        modified: mediaSession.isCameraControlModified(id),
        min: cap.min,
        max: cap.max,
        step: cap.step,
        value: val,
        defaultValue: def,
        onChange: (v) => mediaSession.applyCameraConstraint(id, v),
        onReset: () => mediaSession.resetCameraControl(id),
      });
    };

    // 1. LENS
    list.push({
      id: 'lens',
      kind: 'lens',
      label: 'LENS',
      modified: mediaSession.isCameraControlModified('lens'),
    });

    // 2. ZOOM
    addSlider('zoom', 'ZOOM');

    // 3. FOCUS (modes + manual focusDistance slider one row above only on MANUAL)
    if (caps.focusMode || caps.focusDistance) {
      const modes = Array.isArray(caps.focusMode) ? caps.focusMode : [];
      const curMode = controls.focusMode ?? modes[0];
      const hasModes = modes.length > 0;
      const showSlider = Boolean(
        caps.focusDistance && (!hasModes || curMode === 'manual')
      );
      const distCap = caps.focusDistance;
      const distVal = distCap
        ? (controls.focusDistance ?? defaults.focusDistance ?? distCap.min)
        : 0;
      const distDef = distCap ? (defaults.focusDistance ?? distCap.min) : 0;

      list.push({
        id: 'focus',
        kind: 'mode-slider',
        label: 'FOCUS',
        modified: mediaSession.isCameraControlModified('focus'),
        modes: modes.map((m) => ({ value: m, label: toModeLabel(m) })),
        modeValue: curMode,
        onModeChange: (v) => mediaSession.applyCameraConstraint('focusMode', v),
        showSlider,
        slider: distCap
          ? {
              id: 'focusDistance',
              label: 'FOCUS DIST',
              valueText: formatRangeVal(distVal, distCap.step),
              modified: mediaSession.isCameraControlModified('focusDistance'),
              min: distCap.min,
              max: distCap.max,
              step: distCap.step,
              value: distVal,
              defaultValue: distDef,
              onChange: (v) => mediaSession.applyCameraConstraint('focusDistance', v),
              onReset: () => mediaSession.resetCameraControl('focusDistance'),
            }
          : null,
      });
    }

    // 4. EV (Exposure Compensation — works in Auto)
    addSlider('exposureCompensation', 'EV');

    // 5. EXPOSURE (modes + ISO/SHUTTER slider one row above only on MANUAL)
    if (caps.exposureMode || manualExpParams.length > 0) {
      const modes = Array.isArray(caps.exposureMode) ? caps.exposureMode : [];
      const curMode = controls.exposureMode ?? modes[0];
      const hasModes = modes.length > 0;
      const showSlider = Boolean(
        activeManualExp && (!hasModes || curMode === 'manual')
      );

      list.push({
        id: 'exposure',
        kind: 'exposure',
        label: 'EXPOSURE',
        modified: mediaSession.isCameraControlModified('exposure'),
        modes: modes.map((m) => ({ value: m, label: toModeLabel(m) })),
        modeValue: curMode,
        onModeChange: (v) => mediaSession.applyCameraConstraint('exposureMode', v),
        showSlider,
      });
    }

    // 6. Hardware ISP sliders
    addSlider('brightness', 'BRIGHT');
    addSlider('contrast', 'CNTRST');
    addSlider('sharpness', 'SHARP');
    addSlider('saturation', 'SAT');

    // 7. Preview FPS
    list.push({
      id: 'fps',
      kind: 'options',
      label: 'FPS',
      modified: mediaSession.isCameraControlModified('fps'),
      value: mediaSession.targetFps,
      allowRetrigger: false,
      options: CAMERA_FPS_OPTIONS.map((f) => ({ value: f, label: String(f) })),
      onChange: (v) => mediaSession.setTargetFps(v),
    });

    return list;
  });

  const activeEntry = $derived(
    cameraEntries.find((item) => item.id === selectedKey) || cameraEntries[0] || null
  );

  const activeKey = $derived(activeEntry?.id ?? '');

  const carouselItems = $derived(
    cameraEntries.map((item) => ({
      id: item.id,
      label: item.label,
      modified: item.modified,
    }))
  );

  function handleOptionClick(entry, optValue) {
    if (disabled) return;
    if (!entry.allowRetrigger && entry.value === optValue) return;
    triggerHapticPulse(HAPTIC_TAP);
    entry.onChange(optValue);
  }

  function handleModeClick(entry, modeVal) {
    if (disabled) return;
    if (modeVal !== 'single-shot' && entry.modeValue === modeVal) return;
    triggerHapticPulse(HAPTIC_TAP);
    entry.onModeChange(modeVal);
  }
</script>

{#if !isActiveCamera}
  <div class="inactive">
    <p class="hint">
      {mediaSession.isImportMode
        ? 'CAMERA IS PAUSED WHILE VIEWING AN IMPORTED IMAGE.'
        : mediaSession.cameraError || 'CAMERA IS NOT ACTIVE.'}
    </p>
    <Button
      active
      onclick={() => {
        if (disabled) return;
        mediaSession.enterCamera();
      }}
      disabled={disabled || mediaSession.cameraStatus === 'starting'}
    >
      <Camera size={15} strokeWidth={1.5} />
      {mediaSession.cameraStatus === 'starting' ? 'STARTING...' : 'OPEN CAMERA'}
    </Button>
  </div>
{:else if activeEntry}
  <div class="root">
    <!-- Optional manual slider row: appears one row above ONLY on MANUAL -->
    {#if activeEntry.kind === 'mode-slider' && activeEntry.showSlider && activeEntry.slider}
      <div class="manual-slider-row">
        {#key activeEntry.slider.id}
          <DialSliderRow
            label={activeEntry.slider.label}
            valueText={activeEntry.slider.valueText}
            min={activeEntry.slider.min}
            max={activeEntry.slider.max}
            step={activeEntry.slider.step}
            value={activeEntry.slider.value}
            defaultValue={activeEntry.slider.defaultValue}
            modified={activeEntry.slider.modified}
            onChange={activeEntry.slider.onChange}
            onReset={activeEntry.slider.onReset}
            {disabled}
          />
        {/key}
      </div>
    {:else if activeEntry.kind === 'exposure' && activeEntry.showSlider && activeManualExp}
      <div class="manual-slider-row">
        {#if manualExpParams.length > 1}
          <div class="sub-param-row" role="tablist" aria-label="Manual exposure parameter">
            {#each manualExpParams as p (p.id)}
              <button
                type="button"
                role="tab"
                aria-selected={activeManualExp.id === p.id}
                {disabled}
                class={['sub-btn', activeManualExp.id === p.id && 'sub-active']}
                onclick={() => {
                  if (disabled) return;
                  triggerHapticPulse(HAPTIC_TAP);
                  activeManualExpParam = p.id;
                }}
              >
                {p.label}
              </button>
            {/each}
          </div>
        {/if}
        {#key activeManualExp.id}
          <DialSliderRow
            label={activeManualExp.label}
            valueText={activeManualExp.valueText}
            min={activeManualExp.min}
            max={activeManualExp.max}
            step={activeManualExp.step}
            value={activeManualExp.value}
            defaultValue={activeManualExp.defaultValue}
            modified={activeManualExp.modified}
            onChange={(v) => mediaSession.applyCameraConstraint(activeManualExp.id, v)}
            onReset={() => mediaSession.resetCameraControl(activeManualExp.id)}
            {disabled}
          />
        {/key}
      </div>
    {/if}

    <!-- Primary single-row control slot -->
    {#if activeEntry.kind === 'lens'}
      <div class="control-slot">
        <div class="lens-row">
          <Button
            class="lens-btn"
            active={mediaSession.mirrored}
            aria-pressed={mediaSession.mirrored}
            {disabled}
            onclick={() => {
              if (disabled) return;
              mediaSession.toggleMirrored();
            }}
          >
            <FlipHorizontal2 size={14} strokeWidth={1.5} />
            MIRROR X
          </Button>
          <Button
            class="lens-btn"
            active={mediaSession.mirrorY}
            aria-pressed={mediaSession.mirrorY}
            {disabled}
            onclick={() => {
              if (disabled) return;
              mediaSession.toggleMirrorY();
            }}
          >
            <FlipVertical2 size={14} strokeWidth={1.5} />
            MIRROR Y
          </Button>
        </div>
      </div>
    {:else if activeEntry.kind === 'slider'}
      <div class="control-slot control-slot-slider">
        {#key activeEntry.id}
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
    {:else if activeEntry.kind === 'options'}
      <div class="control-slot">
        <div class="options-row" role="radiogroup" aria-label={activeEntry.label}>
          {#each activeEntry.options as opt (opt.value)}
            <button
              type="button"
              role="radio"
              aria-checked={activeEntry.value === opt.value}
              {disabled}
              class={['opt-btn', activeEntry.value === opt.value && 'opt-active']}
              onclick={() => handleOptionClick(activeEntry, opt.value)}
            >
              {opt.label}
            </button>
          {/each}
        </div>
      </div>
    {:else if (activeEntry.kind === 'mode-slider' || activeEntry.kind === 'exposure') && activeEntry.modes.length > 0}
      <div class="control-slot">
        <div class="options-row" role="radiogroup" aria-label={activeEntry.label}>
          {#each activeEntry.modes as m (m.value)}
            <button
              type="button"
              role="radio"
              aria-checked={activeEntry.modeValue === m.value}
              {disabled}
              class={['opt-btn', activeEntry.modeValue === m.value && 'opt-active']}
              onclick={() => handleModeClick(activeEntry, m.value)}
            >
              {m.label}
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <SwipeCarousel
      variant="pill"
      items={carouselItems}
      activeId={activeKey}
      highlighted={true}
      ariaLabel="Camera controls"
      class="sub-nav"
      onSelect={(id) => {
        selectedKey = id;
      }}
      onLongPressActive={(key) => mediaSession.resetCameraControl(key)}
    />
  </div>
{/if}

<style>
  .root {
    display: flex;
    flex-direction: column;
    width: 100%;
    background-color: transparent;
    font-weight: 300;
  }

  .manual-slider-row {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: var(--space-3) var(--space-3) var(--space-1);
    background-color: transparent;
  }

  .sub-param-row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
  }

  .sub-btn {
    padding: 0.15rem 0.45rem;
    border: none;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 0.72rem;
    font-weight: 300;
    letter-spacing: 0.06em;
    opacity: 0.65;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }

  .sub-btn.sub-active {
    color: var(--color-text);
    opacity: 1;
    border-bottom: 1px solid var(--color-text);
  }

  .control-slot {
    min-height: 3.35rem;
    padding: var(--space-3) var(--space-5) var(--space-2);
    background-color: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .control-slot-slider {
    padding-left: var(--space-3);
    padding-right: var(--space-3);
  }

  .lens-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    flex-wrap: nowrap;
  }

  .lens-row :global(.lens-btn) {
    flex: 1 1 0;
    min-width: 0;
    min-height: 2.1rem;
    padding: var(--space-2);
    border: 1px solid var(--color-border-subtle);
    background: #000000;
  }

  .lens-row :global(.lens-btn.active) {
    border-color: var(--color-text);
    background: var(--color-text);
    color: #000000;
  }

  .options-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .options-row::-webkit-scrollbar {
    display: none;
  }

  .opt-btn {
    flex-shrink: 0;
    min-height: 2.1rem;
    padding: 0.35rem 0.75rem;
    border: none;
    background-color: transparent;
    color: var(--color-text-muted);
    font-size: 0.78rem;
    font-weight: 300;
    letter-spacing: 0.06em;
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

  .inactive {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-4) var(--space-5);
    background-color: transparent;
    font-weight: 300;
    text-align: center;
  }

  .hint {
    font-size: var(--text-xs);
    font-weight: 300;
    letter-spacing: 0.04em;
    color: var(--color-text-muted);
    line-height: 1.45;
  }

  @media (min-width: 860px) {
    .root {
      height: 100%;
    }

    .root :global(.sub-nav) {
      order: -2;
      border-bottom: 1px solid var(--color-border-subtle);
    }

    .control-slot {
      flex: 1;
      min-height: 0;
      padding: var(--space-5) var(--space-4);
    }

    .manual-slider-row {
      order: 2;
      flex: 1;
      min-height: 0;
      padding: var(--space-3) var(--space-4) var(--space-4);
      justify-content: center;
    }

    .root:has(.manual-slider-row) .control-slot {
      flex: 0 0 auto;
      padding: var(--space-3) var(--space-4) var(--space-1);
    }

    .lens-row {
      flex-direction: column;
      align-items: stretch;
      max-width: 14rem;
      gap: 0.55rem;
    }

    .lens-row :global(.lens-btn) {
      flex: 0 0 auto;
      width: 100%;
      min-height: 2.5rem;
    }

    .options-row {
      flex-direction: column;
      align-items: stretch;
      max-width: 14rem;
      gap: 0.45rem;
      overflow: visible;
    }

    .root:has(.manual-slider-row) .options-row {
      flex-direction: row;
      max-width: 100%;
      gap: 0.35rem;
    }

    .opt-btn {
      width: 100%;
      min-height: 2.4rem;
      padding: 0.5rem 0.9rem;
    }

    .root:has(.manual-slider-row) .opt-btn {
      width: auto;
      min-height: 2rem;
      padding: 0.35rem 0.75rem;
    }

    .inactive {
      height: 100%;
      justify-content: center;
    }
  }
</style>
