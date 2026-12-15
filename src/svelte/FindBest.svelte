<script lang="ts">
  import { getSolverWasm } from "./lib/solverWasm";
  import { Button } from "contain-css-svelte";
  import { onDestroy } from "svelte";
  import Progress from "./Progress.svelte";
  import { addToCompare } from "./lib/compare";
  import type { PreferenceData, ScheduleInfo, WorkerMessage } from "../types";

  /*
   * "Find best schedule": hands the whole problem to an integer-programming
   * solver, which finds the highest-scoring valid schedule for the current
   * weights and proves nothing can beat it. While it works it reports the best
   * schedule so far and a ceiling ("no schedule can score above this"); when
   * they meet, the schedule is the best possible.
   *
   * The solve blocks its worker, so it gets a worker of its own, and Stop
   * simply ends that worker. Every better schedule is sent back as soon as it
   * is found, so stopping never loses work.
   */

  export let schedulerData: PreferenceData | null = null;
  export let getWorkerUrl: () => Promise<string | null>;
  export let startSchedule: ScheduleInfo | null = null;
  export let addSchedule: (schedule: ScheduleInfo) => boolean;
  export let onWrite: (schedule: ScheduleInfo) => Promise<void>;

  type Rule = "auto" | "open" | "closed";
  let rules: Record<string, Rule> = {};
  let showRules = false;

  let solverWorker: Worker | null = null;
  let running = false;
  let phase = "";
  let best: number | undefined;
  let bound: number | undefined;
  let seconds = 0;
  let found: ScheduleInfo | null = null;
  let outcome = "";
  let error = "";
  let writing = false;
  let adding = false;
  let writeResult = "";

  $: activities = schedulerData?.activities ?? [];
  $: ruleCount = Object.values(rules).filter((r) => r !== "auto").length;
  $: gap = best !== undefined && bound !== undefined ? Math.max(0, bound - best) : undefined;

  const finish = () => {
    solverWorker?.terminate();
    solverWorker = null;
    running = false;
  };

  const start = async () => {
    if (!schedulerData || running) return;
    error = "";
    outcome = "";
    writeResult = "";
    found = null;
    best = bound = undefined;
    seconds = 0;
    running = true;
    phase = "Loading the solver...";
    let wasm: ArrayBuffer;
    try {
      wasm = await getSolverWasm();
      const url = await getWorkerUrl();
      if (!url) throw new Error("Could not start a worker.");
      if (!running) return; // stopped while loading
      solverWorker = new Worker(url);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      running = false;
      return;
    }
    solverWorker.onmessage = (event) => handle(event.data as WorkerMessage);
    solverWorker.onerror = (event) => {
      error = event.message || "The solver stopped with an error.";
      finish();
    };
    const forceOpen = Object.keys(rules).filter((a) => rules[a] === "open");
    const forceClosed = Object.keys(rules).filter((a) => rules[a] === "closed");
    solverWorker.postMessage({
      type: "optimize",
      payload: {
        wasm,
        prefs: schedulerData.studentPreferences,
        activities: schedulerData.activities,
        scoringOptions: schedulerData.scoringOptions,
        options: {
          // A starting schedule only helps if it obeys the open/closed rules;
          // the solver checks and ignores one that doesn't.
          start: startSchedule && !startSchedule.invalid ? startSchedule.schedule : undefined,
          forceOpen,
          forceClosed,
        },
      },
    });
  };

  const handle = (m: WorkerMessage) => {
    switch (m.type) {
      case "started":
        phase = m.message;
        break;
      case "solverProgress":
        phase = "Searching";
        if (m.best !== undefined) best = m.best;
        if (m.bound !== undefined) bound = m.bound;
        seconds = m.seconds ?? seconds;
        break;
      case "improved":
        if (m.schedule) {
          found = m.schedule;
          best = m.schedule.score;
          addSchedule(m.schedule);
        }
        break;
      case "solverDone":
        if (m.schedule) {
          found = m.schedule;
          addSchedule(m.schedule);
        }
        best = m.best ?? best;
        bound = m.bound ?? bound;
        seconds = m.seconds ?? seconds;
        outcome = describe(m.message, m.usedForbidden);
        finish();
        break;
      case "error":
        error = m.message;
        finish();
        break;
    }
  };

  const describe = (status: string, usedForbidden?: boolean) => {
    const extra = usedForbidden
      ? " Some students had to go somewhere marked off-limits for them."
      : "";
    switch (status) {
      case "optimal":
        return `Proven best (${fmtTime(seconds)}).${extra}`;
      case "timeLimit":
        return `Time ran out. ${gapText()}${extra}`;
      case "infeasible":
        return "No valid schedule fits these sizes, minimums and rules.";
      default:
        return `Solver finished (${status}). ${gapText()}${extra}`;
    }
  };

  const gapText = () =>
    best !== undefined && bound !== undefined
      ? `Best ${best}, ceiling ${Math.floor(bound + 1e-6)}.`
      : "";

  const stop = () => {
    finish();
    outcome = found
      ? `Stopped. ${gapText()}`
      : "Stopped before finding a schedule.";
  };

  const write = async () => {
    const target = found;
    if (!target || writing) return;
    writing = true;
    writeResult = "";
    try {
      await onWrite(target);
      writeResult = `Wrote ${target.score}.`;
    } catch (e) {
      error = `Could not write the schedule: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      writing = false;
    }
  };

  const fmtTime = (s: number) =>
    s < 90 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;

  onDestroy(finish);
</script>

<section class="find-best">
  <h3>Find the best schedule</h3>
  <p class="hint">
    Find a provably highest-scoring schedule using Integer Programming. Runs
    until it proves the best or is stopped.
  </p>

  <div class="controls">
    <Button primary disabled={running || !schedulerData} on:click={start}>
      {running ? "Finding…" : "Find best schedule"}
    </Button>
    {#if running}
      <Button on:click={stop}>Stop</Button>
    {/if}
  </div>

  <details bind:open={showRules}>
    <summary>
      Must-run / can't-run activities{ruleCount ? ` (${ruleCount} set)` : ""}
    </summary>
    <table class="rules">
      {#each activities as act (act.activity)}
        <tr>
          <td>{act.activity}</td>
          <td>
            <select
              value={rules[act.activity] ?? "auto"}
              disabled={running}
              on:change={(e) => (rules = { ...rules, [act.activity]: e.currentTarget.value })}
            >
              <option value="auto">Solver decides</option>
              <option value="open">Must run</option>
              <option value="closed">Can't run</option>
            </select>
          </td>
        </tr>
      {/each}
    </table>
  </details>

  {#if running}
    <Progress state="inprogress" indeterminate>
      {#if best !== undefined}
        Best so far {best}{#if bound !== undefined}, can't beat {Math.floor(bound + 1e-6)}
          (gap {Math.round(gap ?? 0)}){/if} · {fmtTime(seconds)}
      {:else}
        {phase} {seconds ? `· ${fmtTime(seconds)}` : ""}
      {/if}
    </Progress>
  {/if}

  {#if outcome}<p class="outcome">{outcome}</p>{/if}
  {#if error}<p class="error">{error}</p>{/if}

  {#if found && !running}
    <div class="controls">
      <Button disabled={writing} on:click={write}>
        {writing ? "Writing…" : `Write (${found.score})`}
      </Button>
      <Button
        disabled={adding}
        on:click={async () => {
          adding = true;
          writeResult = await addToCompare(found);
          adding = false;
        }}>{adding ? "Adding…" : "Add to compare"}</Button
      >
      {#if writeResult}<span>{writeResult}</span>{/if}
    </div>
  {/if}
</section>

<style>
  .find-best {
    border: 1px solid var(--material-color-blue-grey-200, #ccc);
    border-radius: 6px;
    padding: 0.5em 0.75em;
    margin-bottom: 1em;
  }
  h3 {
    margin: 0 0 0.25em;
    font-size: 14px;
  }
  .hint {
    margin: 0 0 0.5em;
    font-size: 12px;
    opacity: 0.8;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5em;
    margin-bottom: 0.5em;
  }
  details {
    font-size: 12px;
    margin-bottom: 0.5em;
  }
  .rules td {
    padding: 1px 4px;
  }
  .outcome {
    font-size: 12px;
    margin: 0.25em 0;
  }
  .error {
    color: var(--material-color-red-700, #b00);
    font-size: 12px;
  }
</style>
