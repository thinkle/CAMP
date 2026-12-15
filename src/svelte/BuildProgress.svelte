<script lang="ts">
  import Progress from "./Progress.svelte";
  import { Button, MiniButton } from "contain-css-svelte";

  import type { WorkerMessage } from "./../types.ts";

  export let workerIds: string[] = [];
  export let workerMessages: Record<string, WorkerMessage> = {};
  export let stopWorker: (id: string) => void;
  // Reassign (not mutate) so Svelte notices the change.
  let hidden = new Set<string>();
  const hide = (id: string) => (hidden = new Set(hidden).add(id));
  const show = (id: string) => {
    const next = new Set(hidden);
    next.delete(id);
    hidden = next;
  };
</script>

<div class="progress">
  {#each workerIds as id}
    {@const message = workerMessages[id]}
    {#if message && (!hidden.has(id) || !message.complete)}
      <div class="job">
        <Progress
          state={message.complete ? "complete" : "inprogress"}
          indeterminate={!message.complete && !message.total}
          max={message.complete && !message.total ? 1 : message.total}
          value={message.complete && !message.total ? 1 : message.count}
        >
          {#if message.message}{message.message}
          {/if}
          {#if message.schedule}
            <b>{message.schedule.score}</b>
            ({message.schedule.alg})
            <span style="font-size:x-small"
              >{message.schedule.id.slice(0, 3)}...{message.schedule.id.slice(
                -3
              )}</span
            >
          {/if}
        </Progress>
        {#if !message.complete}
          <Button on:click={() => stopWorker(id)}>Stop</Button>
          {#if hidden.has(id)}
            <MiniButton on:click={() => show(id)}>&plus;</MiniButton>
          {/if}
        {:else}
          <MiniButton on:click={() => hide(id)} aria-label="Dismiss"
            >&times;</MiniButton
          >
        {/if}
      </div>
    {/if}
  {/each}
</div>

<style>
  .progress {
    margin-bottom: 1rem;
  }
  .job {
    display: flex;
    align-items: center;
    gap: 0.5em;
    margin-bottom: 0.25em;
    font-size: 12px;
  }
  .job > :global(.progress-container) {
    flex: 1;
    min-width: 0;
  }
</style>
