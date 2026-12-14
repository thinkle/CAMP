<script lang="ts">
  export let state = "inprogress";
  export let value: number | "indeterminate" | undefined = undefined;
  export let max = 100;
  export let indeterminate = false;

  // Worker status messages need not contain counts. The current library uses
  // a string sentinel, whereas CAMP's older callers use an indeterminate flag.
  $: validMax = Number.isFinite(max) && max > 0;
  $: safeMax = validMax ? max : 100;
  $: safeValue = indeterminate || !validMax ||
    typeof value !== "number" || !Number.isFinite(value)
      ? "indeterminate"
      : Math.max(0, Math.min(value, safeMax));
</script>

<div class="progress-container" data-state={state} {...$$restProps}>
  {#if safeValue === "indeterminate"}
    <progress aria-label="Progress" max={safeMax} />
  {:else}
    <progress aria-label="Progress" max={safeMax} value={safeValue} />
  {/if}
  <div class="progress-text"><slot /></div>
</div>

<style>
  .progress-container {
    position: relative;
    padding: 0.5em;
    background: var(--surface-bg, #efebe9);
    color: var(--surface-fg, #1b5e20);
    font-size: var(--progress-font-size, inherit);
    min-height: var(--progress-height, 2em);
  }
  progress {
    display: block;
    width: 100%;
    height: 0.5em;
    accent-color: var(--heading-fg, #388e3c);
  }
  .progress-text { margin-top: 0.4em; }
  @media (prefers-reduced-motion: reduce) {
    progress { animation: none; }
  }
</style>
