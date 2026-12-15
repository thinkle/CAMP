<script lang="ts">
  import Progress from "./Progress.svelte";
  import { Button, Table } from "contain-css-svelte";
  import { onDestroy, tick } from "svelte";
  import { SEARCH_ACTIONS, SEARCH_PROGRESS, type SearchAction } from "./lib/searchActions";
  import type { WorkerLike } from "./lib/workerPool";
  import type {
    ScheduleInfo,
    PreferenceData,
    WorkerMessage,
    ClusterInfo,
  } from "../types";
  import {
    selectSmatteringOfTopSchedules,
    selectUnexploredCluster,
    selectSmallClustersForCrossbreeding,
  } from "./lib/evolveHelper";

  export let worker: WorkerLike | null;
  export let initializeWorker: () => Promise<void>;
  export let schedulerData: PreferenceData | null;
  export let schedules: ScheduleInfo[] = [];
  export let bestSchedule: ScheduleInfo | undefined = undefined;
  export let mostRecentSchedule: ScheduleInfo | undefined = undefined;
  export let rounds: number = 10;
  export let stopWorker: (workerId: number) => void;
  export let clusters: ClusterInfo[] = [];
  export let onExplore: () => void = () => {};
  export let onWrite: (schedule: ScheduleInfo) => Promise<void> = async () => {};

  // Snapshot the best schedule at click time: the search may keep finding
  // better ones while the write is running.
  let writing = false;
  let writeResult = "";
  let writeError = "";
  const writeBest = async () => {
    const target = bestSchedule;
    if (!target || writing) return;
    writing = true;
    writeError = "";
    writeResult = `Writing schedule with score ${target.score}…`;
    try {
      await onWrite(target);
      writeResult = `Wrote schedule with score ${target.score} at ${new Date().toLocaleTimeString()}.`;
    } catch (error) {
      writeResult = "";
      writeError = `Could not write the schedule: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      writing = false;
    }
  };

  type WorkerState = {
    id: number;
    running: boolean;
    type:
      | "generated"
      | "started"
      | "evolved"
      | "error"
      | "clustered"
      | "stopped";
    message: string;
  };
  export let lastWorkerState: WorkerState | null = null;

  let autoBuildRunning = false;
  let autoBuildStep: "idle" | "generate" | "evolve" | "cluster" = "idle";
  let currentAction: SearchAction = "generate";
  let actionRunning = false;
  let myWorkerIds = new Set<number>();
  let lastSeenWorkerId = 0;
  let evolveStrategy: "smattering" | "unexplored" | "crossbreed" = "smattering";
  let waitingForClustersToUpdate = false;
  let lastClusterCount = 0;
  let starting = false;
  let searchStartedAt: number | null = null;
  let searchStoppedAt: number | null = null;
  let startingScheduleCount = 0;
  let startingBestScore: number | null = null;
  let searchError = "";
  let now = Date.now();
  $: elapsedSeconds = searchStartedAt === null ? 0 : Math.max(0,
    Math.floor(((searchStoppedAt ?? now) - searchStartedAt) / 1000));
  $: elapsedLabel = `${Math.floor(elapsedSeconds / 60)}:${String(elapsedSeconds % 60).padStart(2, "0")}`;
  $: schedulesFound = Math.max(0, schedules.length - startingScheduleCount);
  $: scoreGain = startingBestScore !== null && bestSchedule
    ? bestSchedule.score - startingBestScore : null;
  $: phase = SEARCH_PROGRESS[currentAction];

  let lastBestId = "";
  let lastBestScore = -Infinity; // Track actual score to detect real improvements
  let lastImprovementTime: Date | null = null;
  let currentStrategyStartTime: Date | null = null; // Track when current strategy started
  let lastScheduleTime: Date | null = null;

  let improvementRecord: { time: Date; score: number }[] = [];

  type LogEntry = {
    time: Date;
    step: string;
    strategy?: string;
    action: string;
    details?: string;
    bestScore?: number;
    scheduleCount: number;
  };
  let activityLog: LogEntry[] = [];

  const addLog = (
    step: string,
    action: string,
    details?: string,
    strategy?: string,
  ) => {
    activityLog = [
      {
        time: new Date(),
        step,
        action,
        details,
        strategy,
        bestScore: bestSchedule?.score,
        scheduleCount: schedules.length,
      },
      ...activityLog,
    ];
    // Keep only last 100 entries
    if (activityLog.length > 100) {
      activityLog = activityLog.slice(0, 100);
    }
  };

  let iterationCount = 0;
  let basePatienceSeconds = 2; // Base patience: 2 seconds for testing (grows exponentially)
  let currentPatienceThreshold = 2;
  let timeSinceImprovement: number | null = null;
  let timeInterval: number | null = null;
  let evolutionCycleCount = 0; // Track how many times we've evolved
  let evolvePopulationSize = 15; // Start with 15, grows to 50
  let strategiesTriedSinceImprovement = 0; // Track how many strategies we've tried
  let handlingStagnation = false; // Prevent multiple rapid stagnation triggers

  $: if (bestSchedule && bestSchedule.score > lastBestScore) {
    lastBestId = bestSchedule.id;
    lastBestScore = bestSchedule.score;
    lastImprovementTime = new Date();
    strategiesTriedSinceImprovement = 0; // Reset strategies counter
    console.log(
      `AutoBuild: NEW IMPROVEMENT! Score: ${bestSchedule.score}`,
    );
    improvementRecord = [
      {
        time: lastImprovementTime,
        score: bestSchedule.score,
      },
      ...improvementRecord,
    ];
  }
  $: if (mostRecentSchedule) {
    lastScheduleTime = new Date();
  }

  // Update timeSinceImprovement continuously and check for stagnation
  $: if (autoBuildRunning) {
    if (!timeInterval) {
      timeInterval = setInterval(() => {
        now = Date.now();

        // Calculate both times
        const timeSinceStrategyStart = currentStrategyStartTime
          ? Math.floor((now - currentStrategyStartTime.getTime()) / 1000)
          : 0;
        const timeSinceLastImprovement = lastImprovementTime
          ? Math.floor((now - lastImprovementTime.getTime()) / 1000)
          : 0;

        timeSinceImprovement = timeSinceLastImprovement; // For display

        // Check for stagnation: strategy running long enough AND no recent improvement
        if (
          !handlingStagnation &&
          autoBuildStep === "evolve" &&
          timeSinceStrategyStart > currentPatienceThreshold &&
          timeSinceLastImprovement > currentPatienceThreshold
        ) {
          handleStagnation();
        }
      }, 1000) as unknown as number;
    }
  } else if (timeInterval) {
    clearInterval(timeInterval);
    timeInterval = null;
    timeSinceImprovement = null;
  }

  function handleStagnation() {
    if (handlingStagnation) {
      console.log("AutoBuild: Already handling stagnation, skipping");
      return; // Already handling, don't re-trigger
    }

    handlingStagnation = true; // Prevent re-triggers
    const currentStrategy = evolveStrategy;
    console.log(
      `AutoBuild: Stagnation detected (${timeSinceImprovement}s > ${currentPatienceThreshold}s), moving to next strategy`,
    );

    strategiesTriedSinceImprovement++;

    // After trying all 3 strategies, recluster before trying again
    if (strategiesTriedSinceImprovement >= 3) {
      iterationCount++;
      currentPatienceThreshold =
        basePatienceSeconds * Math.pow(2, iterationCount);
      strategiesTriedSinceImprovement = 0; // Reset for next round
      console.log(
        `AutoBuild: Tried all 3 strategies, reclustering. Patience now ${currentPatienceThreshold}s (iteration ${iterationCount})`,
      );
      addLog(
        "cycle-complete",
        "Completed 3 strategies - reclustering",
        `Patience now ${currentPatienceThreshold}s (iteration ${iterationCount})`,
      );

      // Stop any running workers before clustering
      console.log("AutoBuild: Stopping workers before recluster:", Array.from(myWorkerIds));
      for (let workerId of myWorkerIds) {
        stopWorker(workerId);
      }
      myWorkerIds.clear();

      // Start clustering
      autoBuildStep = "cluster";
      handlingStagnation = false;

      if (worker && schedulerData && schedules.length >= 4) {
        currentAction = "cluster";
        actionRunning = true;
        addLog("cluster", SEARCH_ACTIONS.cluster, `${schedules.length} schedules`);
        const workerId = worker.postMessage({
          type: "cluster",
          payload: {
            schedules: schedules,
            prefs: schedulerData.studentPreferences,
            activities: schedulerData.activities,
            threshold: 0.9,
            clusters: new Map(),
            referenceSchedules: [],
          },
        });
        console.log("AutoBuild: *** STARTING CLUSTER with worker ID:", workerId);
        if (workerId) myWorkerIds.add(workerId);
      }
    } else {
      // Just trigger evolution with next strategy
      console.log(
        `AutoBuild: Moving to next strategy (${strategiesTriedSinceImprovement}/3 tried)`,
      );
      addLog(
        "strategy",
        "Trying next evolution strategy",
        `${strategiesTriedSinceImprovement}/3 strategies tried`,
      );

      // Stop any running workers before starting next strategy
      console.log("AutoBuild: Stopping workers before strategy switch:", Array.from(myWorkerIds));
      for (let workerId of myWorkerIds) {
        stopWorker(workerId);
      }
      myWorkerIds.clear();
      handlingStagnation = false;

      // Reset strategy timer to give new strategy a fresh chance
      currentStrategyStartTime = new Date();
      console.log("AutoBuild: Reset strategy timer for new strategy");

      // Trigger evolution by setting waitingForClustersToUpdate
      // This will use the existing clusters and start evolution with next strategy
      waitingForClustersToUpdate = true;
    }
  }

  // When clusters update after clustering OR when switching strategies, start evolution
  $: if (waitingForClustersToUpdate) {
    waitingForClustersToUpdate = false;

    // Only log cluster update if clusters actually changed
    if (clusters.length > lastClusterCount) {
      lastClusterCount = clusters.length;
      addLog("cluster", "Clusters updated", `${clusters.length} clusters`);
    }

    currentStrategyStartTime = new Date(); // Start timing this strategy

    if (worker && schedulerData) {
      currentAction = evolveStrategy;
      // Rotate through evolution strategies
      let schedulesToEvolve: ScheduleInfo[] = [];
      if (evolveStrategy === "smattering") {
        schedulesToEvolve = selectSmatteringOfTopSchedules(schedules);
        // Limit to evolvePopulationSize
        if (schedulesToEvolve.length > evolvePopulationSize) {
          schedulesToEvolve = schedulesToEvolve.slice(0, evolvePopulationSize);
        }
        evolutionCycleCount++;
        evolvePopulationSize = Math.min(
          50,
          15 + Math.floor(evolutionCycleCount / 3) * 10,
        );
        evolveStrategy = "unexplored";
      } else if (evolveStrategy === "unexplored") {
        schedulesToEvolve = selectUnexploredCluster(clusters);
        // Limit to evolvePopulationSize
        if (schedulesToEvolve.length > evolvePopulationSize) {
          schedulesToEvolve = schedulesToEvolve.slice(0, evolvePopulationSize);
        }
        evolutionCycleCount++;
        evolvePopulationSize = Math.min(
          50,
          15 + Math.floor(evolutionCycleCount / 3) * 10,
        );
        evolveStrategy = "crossbreed";
      } else {
        schedulesToEvolve = selectSmallClustersForCrossbreeding(clusters);
        // Limit to evolvePopulationSize
        if (schedulesToEvolve.length > evolvePopulationSize) {
          schedulesToEvolve = schedulesToEvolve.slice(0, evolvePopulationSize);
        }
        evolutionCycleCount++;
        evolvePopulationSize = Math.min(
          50,
          15 + Math.floor(evolutionCycleCount / 3) * 10,
        );
        evolveStrategy = "smattering";
      }

      if (schedulesToEvolve.length > 0) {
        actionRunning = true;
        addLog("evolve", SEARCH_ACTIONS[currentAction],
          `${schedulesToEvolve.length} schedules (cycle ${evolutionCycleCount})`, currentAction);
        const workerId = worker.postMessage({
          type: "evolve",
          payload: {
            population: schedulesToEvolve,
            prefs: schedulerData.studentPreferences,
            activities: schedulerData.activities,
            rounds: rounds,
            scoringOptions: schedulerData.scoringOptions,
          },
        });
        console.log(
          "AutoBuild: *** STARTING EVOLVE with worker ID:",
          workerId,
          "Population:",
          schedulesToEvolve.length,
        );
        if (workerId) myWorkerIds.add(workerId);
      } else {
        addLog("evolve", `Skipped ${SEARCH_ACTIONS[currentAction]}`,
          "No eligible schedules for this action.", currentAction);
        console.log(
          "AutoBuild: No schedules to evolve after clustering, generating more...",
        );
        // If we can't find schedules to evolve, try generating more
        autoBuildStep = "generate";
        currentAction = "generate";
        actionRunning = true;
        addLog("generate", SEARCH_ACTIONS.generate, `All algorithms, ${rounds} rounds`);
        const workerId = worker.postMessage({
          type: "generate",
          payload: {
            prefs: schedulerData.studentPreferences,
            activities: schedulerData.activities,
            rounds: rounds,
            algs: undefined,
            scoringOptions: schedulerData.scoringOptions,
          },
        });
        if (workerId) myWorkerIds.add(workerId);
      }
    }
  }

  const startAutoBuild = async () => {
    if (starting || autoBuildRunning) return;
    starting = true;
    searchError = "";
    try {
      if (!worker) await initializeWorker();
      await tick();
      if (!worker || !schedulerData) {
        searchError = "Could not start the search. Load preferences and try again.";
        return;
      }
    } catch (error) {
      searchError = error instanceof Error ? error.message : "Could not start the search.";
      return;
    } finally {
      starting = false;
    }
    searchStartedAt = Date.now();
    now = searchStartedAt;
    searchStoppedAt = null;
    startingScheduleCount = schedules.length;
    startingBestScore = bestSchedule?.score ?? null;
    lastImprovementTime = new Date();
    iterationCount = 0;
    evolutionCycleCount = 0;
    evolvePopulationSize = 15;
    strategiesTriedSinceImprovement = 0;
    currentPatienceThreshold = basePatienceSeconds;
    handlingStagnation = false;
    waitingForClustersToUpdate = false;
    evolveStrategy = "smattering";
    improvementRecord = [];
    autoBuildRunning = true;
    myWorkerIds.clear();
    addLog("start", "Search started");
    // Step 1: Generate
    if (worker && schedulerData) {
      autoBuildStep = "generate";
      currentAction = "generate";
      actionRunning = true;
      addLog("generate", SEARCH_ACTIONS.generate, `All algorithms, ${rounds} rounds`);
      const workerId = worker.postMessage({
        type: "generate",
        payload: {
          prefs: schedulerData.studentPreferences,
          activities: schedulerData.activities,
          rounds: rounds,
          algs: undefined,
          scoringOptions: schedulerData.scoringOptions,
        },
      });
      console.log("AutoBuild: *** STARTING GENERATE with worker ID:", workerId);
      if (workerId) myWorkerIds.add(workerId);
      console.log(
        "AutoBuild: My worker IDs after start:",
        Array.from(myWorkerIds),
      );
    }
  };

  const stopAutoBuild = () => {
    autoBuildRunning = false;
    autoBuildStep = "idle";
    actionRunning = false;
    searchStoppedAt = Date.now();
    waitingForClustersToUpdate = false;
    addLog("stop", "Search stopped", `Last action: ${SEARCH_ACTIONS[currentAction]}`);
    for (let workerId of myWorkerIds) {
      stopWorker(workerId);
    }
    myWorkerIds.clear();
  };

  // React to worker messages
  $: if (lastWorkerState && autoBuildRunning) {
    console.log("AutoBuild: New worker state", lastWorkerState);
    console.log("AutoBuild: My worker IDs:", Array.from(myWorkerIds));
    console.log(
      "AutoBuild: Is my worker?",
      myWorkerIds.has(lastWorkerState.id),
    );
    lastSeenWorkerId = lastWorkerState.id;
    if (myWorkerIds.has(lastWorkerState.id)) {
      console.log("AutoBuild: Handling message from my worker");
      handleWorkerMessage(lastWorkerState);
    } else {
      console.log("AutoBuild: Ignoring message from other worker");
    }
  }

  const handleWorkerMessage = (message: WorkerState) => {
    console.log("AutoBuild: handleWorkerMessage: ", message);
    if (message.type === "error") {
      searchError = message.message;
      stopAutoBuild();
      return;
    }
    if (autoBuildStep === "generate" && message.type === "stopped") {
      actionRunning = false;
      // Generation done, now cluster
      myWorkerIds.clear();
      addLog(
        "generate",
        `${SEARCH_ACTIONS.generate} finished`,
        `${schedules.length} schedules`,
      );

      if (worker && schedulerData && schedules.length >= 4) {
        autoBuildStep = "cluster";
        currentAction = "cluster";
        actionRunning = true;
        addLog(
          "cluster",
          SEARCH_ACTIONS.cluster,
          `${schedules.length} schedules`,
        );
        const workerId = worker.postMessage({
          type: "cluster",
          payload: {
            schedules: schedules,
            prefs: schedulerData.studentPreferences,
            activities: schedulerData.activities,
            threshold: 0.9,
            clusters: new Map(),
            referenceSchedules: [],
          },
        });
        console.log("AutoBuild: *** STARTING CLUSTER with worker ID:", workerId);
        if (workerId) myWorkerIds.add(workerId);
      } else {
        searchError = schedules.length === 0
          ? "No schedules found. Check the group sizes and preferences in the sheet."
          : "Too few different schedules to continue automatically. The results are ready to view.";
        stopAutoBuild();
      }
    } else if (autoBuildStep === "cluster" && message.type === "clustered") {
      actionRunning = false;
      // Clustering done, now evolve
      myWorkerIds.clear();
      // Note: clusters prop updates after this handler runs, so we wait for it
      addLog(
        "cluster",
        `${SEARCH_ACTIONS.cluster} finished`,
        `${schedules.length} schedules clustered`,
      );

      if (worker && schedules.length >= 4) {
        // Wait for clusters to update before starting evolution
        waitingForClustersToUpdate = true;
        autoBuildStep = "evolve";
      } else {
        console.log("AutoBuild: Not enough data to evolve, waiting...");
      }
    } else if (autoBuildStep === "evolve" && message.type === "stopped") {
      actionRunning = false;
      myWorkerIds.delete(message.id);
      addLog("evolve", `${SEARCH_ACTIONS[currentAction]} finished`, message.message);
    }
    // Stagnation detection advances to the next action after completed evolution.
  };

  onDestroy(() => {
    if (autoBuildRunning) stopAutoBuild();
    if (timeInterval) clearInterval(timeInterval);
  });
</script>

<div class="auto-build-controls">
  <p>Search keeps the best schedules it finds. You can stop at any time.</p>
  {#if autoBuildRunning}
    <Button on:click={stopAutoBuild}>Stop searching</Button>
  {:else}
    <Button primary disabled={starting || !schedulerData} on:click={startAutoBuild}
      >{starting ? "Starting search…" : "Search for schedules"}</Button>
  {/if}

  <p class="search-status" aria-live="polite">
    {#if autoBuildRunning && actionRunning}<strong>{phase.verb}…</strong>{#if phase.detail}{" "}<span class="phase-detail">({phase.detail})</span>{/if}
    {:else if autoBuildRunning}Choosing the next step…
    {:else if searchStartedAt !== null}Search stopped. Your best schedules are kept.
    {:else}Ready to search.{/if}
  </p>
  {#if autoBuildRunning && actionRunning}
    <Progress state="inprogress" indeterminate={true} />
  {/if}
  {#if searchError}<p role="alert">{searchError}</p>{/if}

  {#if searchStartedAt !== null || bestSchedule}
    <Table>
      <tr><th scope="row">Best score</th><td>{bestSchedule ? bestSchedule.score : "No results yet"}</td></tr>
      {#if scoreGain !== null}
        <tr><th scope="row">Score gained</th><td>{scoreGain > 0 ? "+" : ""}{scoreGain}</td></tr>
      {/if}
      {#if searchStartedAt !== null}
        <tr><th scope="row">Schedules found</th><td>{schedulesFound}</td></tr>
        <tr><th scope="row">Elapsed</th><td>{elapsedLabel}</td></tr>
      {/if}
      <tr><th scope="row">Total schedules</th><td>{schedules.length}</td></tr>
    </Table>
  {/if}

  {#if bestSchedule}
    <div class="best-actions">
      <Button disabled={writing} on:click={writeBest}
        >{writing ? "Writing…" : `Write best schedule (${bestSchedule.score})`}</Button>
      <Button on:click={onExplore}>View schedules</Button>
    </div>
    {#if writing}
      <Progress state="inprogress" indeterminate={true}>
        {writeResult} Leave the sheet alone until it finishes.
      </Progress>
    {:else if writeResult}<p aria-live="polite">{writeResult}</p>{/if}
    {#if writeError}<p role="alert">{writeError}</p>{/if}
  {/if}

  {#if activityLog.length > 0}
    <details open class="action-history">
      <summary>Action history ({activityLog.length})</summary>
      <ol>
        {#each activityLog as entry}
          <li>
            <div><time>{entry.time.toLocaleTimeString()}</time> <strong>{entry.action}</strong></div>
            {#if entry.details}<div>{entry.details}</div>{/if}
            <div class="action-result">
              {entry.scheduleCount} schedules{entry.bestScore !== undefined ? ` · Best score ${entry.bestScore}` : ""}
            </div>
          </li>
        {/each}
      </ol>
    </details>
  {/if}

  {#if improvementRecord.length > 0}
    <details>
      <summary>Score history</summary>
      <Table>
        <tr><th scope="col">Time</th><th scope="col">Best score</th></tr>
        {#each improvementRecord as record}
          <tr><td>{record.time.toLocaleTimeString()}</td><td>{record.score}</td></tr>
        {/each}
      </Table>
    </details>
  {/if}
</div>

<style>
  .auto-build-controls { padding-top: 0.5rem; }
  .search-status { margin: 0.75rem 0; }
  .phase-detail { font-size: 0.9em; }
  .auto-build-controls :global(table) { width: 100%; }
  .auto-build-controls :global(th) { text-align: left; }
  .auto-build-controls :global(td) { text-align: right; }
  .best-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.5rem; }
  .action-history { margin-top: 0.75rem; }
  .action-history ol { max-height: 16rem; overflow-y: auto; list-style: none; padding: 0; margin: 0.5rem 0; }
  .action-history li { padding: 0.5rem 0; border-bottom: 1px solid var(--border-color, #ccc); overflow-wrap: anywhere; }
  .action-history time, .action-result { font-size: 0.85em; }
</style>
