<script lang="ts">
  import Progress from "./Progress.svelte";
  import AutoBuild from "./AutoBuild.svelte";
  import FindBest from "./FindBest.svelte";
  import LatestSchedules from "./LatestSchedules.svelte";
  import Clusterer from "./Clusterer.svelte";

  import ScheduleImprover from "./ScheduleImprover.svelte";

  import BuildProgress from "./BuildProgress.svelte";

  import ScheduleEvolver from "./ScheduleEvolver.svelte";
  import ScheduleGenerator from "./ScheduleGenerator.svelte";

  import BuildExplorer from "./BuildExplorer.svelte";

  import {
    Button,
    TabBar,
    TabItem,
    FormItem,
    Accordion,
  } from "contain-css-svelte";

  import type {
    PreferenceData,
    Schedule,
    ScheduleInfo,
    WorkerMessage,
  } from "./../types.ts";
  import { GoogleAppsScript } from "./gasApi";
  import { onMount } from "svelte";
  import type { WorkerLike } from "./lib/workerPool";
  import { WorkerPool } from "./lib/workerPool";
  import { idToSchedule, realScore } from "../scheduler";
  import type { FamilyClusters } from "../scheduler/hillclimbing/clusterSchedules";
  import { preparePreferencesForScheduling } from "../scheduler/utils/normalizePreferences";
  import { createScheduleInfo } from "../scheduler/hillclimbing/scheduleInfo";

  let clustering = false; // don't duplicate clustering requests...

  export let data: PreferenceData | null = null;

  let schedulerData: PreferenceData | null = null;
  $: schedulerData = data
    ? {
        ...data,
        studentPreferences: preparePreferencesForScheduling(
          data.studentPreferences,
          data.activities,
        ).studentPreferences,
      }
    : null;

  let worker: WorkerLike | null = null;
  let workerBlobUrl: string | null = null;
  const getWorkerUrl = async () => {
    await initializeWorkerIfNeeded();
    return workerBlobUrl;
  };

  let workerMessages: {
    [key: string]: WorkerMessage;
  } = {};

  let workerIds: string[] = [];
  $: workerIds = Object.keys(workerMessages);

  let workerMessage: string = "No message received yet.";
  let schedules: ScheduleInfo[] = [];
  let scheduleIdSet: Set<string> = new Set();
  let running: boolean = false;

  // Score a schedule against the preferences loaded now. Searches that were
  // started before a reload still send results scored the old way; this
  // makes every schedule in the list comparable. (It also moves hand-placed
  // students into place.)
  const rescore = (info: ScheduleInfo): ScheduleInfo => {
    if (!schedulerData) return info;
    return createScheduleInfo(
      info.schedule,
      schedulerData.studentPreferences,
      schedulerData.activities,
      info.alg,
      info.generation,
      schedulerData.scoringOptions,
    );
  };

  // When preferences are reloaded, rescore everything already in the list.
  let scoredWith: PreferenceData | null = null;
  let rescoreNote = "";
  $: if (schedulerData && schedulerData !== scoredWith) {
    const first = scoredWith === null;
    scoredWith = schedulerData;
    if (!first && schedules.length) rescoreAll();
  }
  const rescoreAll = () => {
    const before = schedules.length;
    const seen = new Set<string>();
    const next: ScheduleInfo[] = [];
    let changed = 0;
    for (const info of schedules) {
      const r = rescore(info);
      if (r.score !== info.score) changed++;
      if (seen.has(r.id)) continue; // two became the same once pinned
      seen.add(r.id);
      next.push(r);
    }
    schedules = next;
    scheduleIdSet = seen;
    rescoreNote = `Rescored ${before} schedules for the new preferences (${changed} changed score).`;
  };

  const addSchedule = (incoming: ScheduleInfo) => {
    const schedule = rescore(incoming);
    if (!scheduleIdSet.has(schedule.id)) {
      schedules = [...schedules, schedule];
      scheduleIdSet.add(schedule.id);
      return true;
    } else {
      console.log("addSchedule: Schedule already exists in list.");
      return false;
    }
  };

  let lastWorkerState: {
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
  } = {
    id: 0,
    running: false,
    type: "stopped",
    message: "Worker not started.",
  };

  // Fetch the worker script and initialize the worker
  const initializeWorkerIfNeeded = async () => {
    if (worker) return; // Already initialized

    try {
      console.log("getWorkerScript starting...");

      // Add a timeout to prevent hanging
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("getWorkerScript timeout")), 10000),
      );

      const workerScriptHtml = await Promise.race([
        GoogleAppsScript.getWorkerScript(),
        timeoutPromise,
      ]);
      console.log(
        "getWorkerScript completed, length:",
        workerScriptHtml?.length,
      );

      const textArea = document.createElement("textarea");
      textArea.innerHTML = workerScriptHtml;
      const workerScript = textArea.value;

      // Create a Blob URL for the worker script
      const blob = new Blob([workerScript], {
        type: "application/javascript",
      });
      const blobUrl = URL.createObjectURL(blob);
      workerBlobUrl = blobUrl;

      // Initialize the worker
      worker = new WorkerPool(blobUrl, 4);
      console.log("WorkerPool created successfully");

      // Listen for messages from the worker
      worker.onmessage = (event) => {
        const message = event.data;
        let id = message.id;
        // Handle different message types from the worker
        switch (message.type) {
          case "started":
            workerMessages[id] = message;
            running = true;
            lastWorkerState = {
              id: id,
              running: running,
              type: message.type,
              message: message.message,
            };
            break;

          case "generated":
            if (addSchedule(message.schedule)) {
              workerMessages[id] = message;
            } else {
              workerMessages[id] = message;
            }
            break;

          case "improved":
            if (addSchedule(message.schedule)) {
              workerMessages[id] = message;
            } else {
              workerMessages[id] = {
                message: "Improvement yielded a duplicate...",
                ...message,
              };
            }
            break;

          case "evolved":
            if (addSchedule(message.schedule)) {
              workerMessages[id] = message;
            } else {
              workerMessages[id] = {
                ...message,
                text: "Evolution yielded a duplicate...",
              };
            }
            break;

          case "error":
            workerMessages[id] = message;
            running = false;
            lastWorkerState = {
              id: id,
              running: running,
              type: message.type,
              message: message.message,
            };
            break;

          case "doneImproving":
            workerMessages[id] = message;
            running = false;
            lastWorkerState = {
              id: id,
              running: running,
              type: message.type,
              message: message.message,
            };
            break;

          case "stopped":
            workerMessages[id] = message;
            running = false;
            lastWorkerState = {
              id: id,
              running: running,
              type: message.type,
              message: message.message,
            };
            break;

          case "clustered":
            clusterMap = message.map;
            workerMessages[id] = message;
            running = false;
            clustering = false;
            lastWorkerState = {
              id: id,
              running: running,
              type: message.type,
              message: message.message,
            };
            break;

          default:
            workerMessages[id] = message;
        }
      };
    } catch (error) {
      console.error("Failed to initialize worker:", error);
      worker = null;
    }
  };

  // Stop the worker process
  const stopWorker = (id) => {
    worker.postMessage({
      type: "stop",
      id,
    });
    running = false;
  };

  const setWorkerMessage = (msg) => {
    workerMessage = msg;
  };

  let rounds = 10;
  let pruneBottomPercent = 50;
  let keepRandomPercent = 5;

  const pruneSchedules = () => {
    if (!schedules.length) return;
    const bottomPercent = Math.min(Math.max(pruneBottomPercent, 0), 100);
    const keepPercent = Math.min(Math.max(keepRandomPercent, 0), 100);
    if (bottomPercent <= 0) return;

    const sorted = [...schedules].sort((a, b) => a.score - b.score);
    const dropCount = Math.floor(sorted.length * (bottomPercent / 100));
    if (dropCount <= 0) return;

    const bottom = sorted.slice(0, dropCount);
    const top = sorted.slice(dropCount);

    const keepCount = Math.floor(dropCount * (keepPercent / 100));
    let keptBottom: ScheduleInfo[] = [];
    if (keepCount > 0) {
      const shuffled = bottom.slice().sort(() => Math.random() - 0.5);
      keptBottom = shuffled.slice(0, keepCount);
    }

    let nextSchedules = [...top, ...keptBottom];
    if (nextSchedules.length === 0 && sorted.length > 0) {
      nextSchedules = [sorted[sorted.length - 1]];
    }

    schedules = nextSchedules;
    scheduleIdSet = new Set(schedules.map((s) => s.id));
    clusterMap = new Map();
    clusters = [];
  };

  // Cleanup the worker on component unmount
  onMount(async () => {
    console.log(
      "WorkerManager mounted - worker will be initialized on first use",
    );

    return () => {
      if (worker) {
        worker.terminate();
      }
    };
  });
  let mostRecentSchedule: ScheduleInfo | undefined = undefined;
  $: mostRecentSchedule = schedules.length && schedules[schedules.length - 1];
  let bestSchedule: ScheduleInfo | undefined = undefined;
  $: bestSchedule =
    schedules.length && schedules.reduce((a, b) => (a.score > b.score ? a : b));

  let tab: "auto" | "save" | "load" | "build" | "explore" = "auto";

  let clusterMap: FamilyClusters = new Map();
  let clusters: {
    reference: Schedule;
    set: Set<Schedule>;
    infoSet: Set<ScheduleInfo>;
    avgScore: Number;
    bestScore: Number;
    bestSchedule: ScheduleInfo;
    name: string;
  }[] = [];
  let existingSet = new Set(schedules.map((s) => s.id));
  $: existingSet = new Set(schedules.map((s) => s.id));

  // 🌍 Persistent Cache: Schedule lookup map
  import { Namer } from "./lib/uniqueNamer";
  let namer = Namer();

  const setClusterMap = (newClusterMap: FamilyClusters) => {
    clusterMap = newClusterMap;
  };
  const setClusters = (newClusters) => {
    clusters = newClusters;
  };

  function evolveScheduleGroup(group: ScheduleInfo[]) {
    if (!schedulerData) return;
    if (group.length > 2) {
      worker.postMessage({
        type: "evolve",
        payload: {
          population: group,
          prefs: schedulerData.studentPreferences,
          activities: schedulerData.activities,
          scoringOptions: schedulerData.scoringOptions,
          existingSet,
          rounds,
        },
      });
      setWorkerMessage("Evolving schedules...");
    }
  }
  const improveSchedule = async (schedule) => {
    if (!worker) {
      await initializeWorker();
    }
    if (!schedulerData) return;
    worker.postMessage({
      type: "improve",
      payload: {
        schedule: schedule,
        prefs: schedulerData.studentPreferences,
        activities: schedulerData.activities,
        scoringOptions: schedulerData.scoringOptions,
        stopAfter: null,
        existingSet,
      },
    });
    setWorkerMessage("Improving the best schedule...");
  };

  let writeScheduleBusy = "";
  let writeScheduleInProgress = false;
  let saveBuildBusy = "";
  let saveBuildInProgress = false;
  let saveBuildProgress = 0;
  let saveBuildTotal = 0;
  let saveBuildCancel = false;

  // ---- Load saved build data ----
  let loadBuildBusy = false;
  let loadBuildMessage = "";
  let loadBuildError = "";
  let mismatchedSameSize: Partial<ScheduleInfo>[] = [];

  const savedStudentCount = (id: string): number | null => {
    try {
      const arr = JSON.parse(atob(id));
      return Array.isArray(arr) ? arr.length : null;
    } catch (e) {
      return null; // unreadable id: reported via the "unreadable" count
    }
  };

  // Decode saved rows into full schedules (scored against current data) and
  // merge them into the current list without dropping anything already there.
  const addSavedSchedules = (rows: Partial<ScheduleInfo>[]) => {
    const known = new Set(schedules.map((s) => s.id));
    const added: ScheduleInfo[] = [];
    const failed: string[] = [];
    for (const row of rows) {
      if (!row.id || known.has(row.id)) continue;
      try {
        const schedule = idToSchedule(
          row.id,
          schedulerData.studentPreferences,
          schedulerData.activities,
        );
        const score = realScore(
          schedule,
          schedulerData.studentPreferences,
          schedulerData.scoringOptions,
          schedulerData.activities,
        ).totalScore;
        added.push({ ...(row as ScheduleInfo), schedule, score });
        known.add(row.id);
      } catch (e) {
        failed.push(e instanceof Error ? e.message : String(e));
      }
    }
    if (added.length) {
      // Oldest first, best last, so the best saved one shows as "latest".
      added.sort((a, b) => a.score - b.score);
      schedules = [...schedules, ...added];
    }
    return { added, failed };
  };

  const loadBuildData = async () => {
    if (!data || !schedulerData) {
      loadBuildError = "Load preferences first.";
      return;
    }
    loadBuildBusy = true;
    loadBuildMessage = "";
    loadBuildError = "";
    mismatchedSameSize = [];
    try {
      const rows = (await GoogleAppsScript.readBuildData(data)) as (Partial<ScheduleInfo> & { hashMatch?: boolean })[];
      if (!rows.length) {
        loadBuildMessage = "No saved schedules found in the Build sheet.";
        return;
      }
      const matching = rows.filter((r) => r.hashMatch);
      const other = rows.filter((r) => !r.hashMatch);
      const current = schedulerData.studentPreferences.length;
      mismatchedSameSize = other.filter((r) => savedStudentCount(r.id) === current);
      const otherSizes = new Set(
        other
          .map((r) => savedStudentCount(r.id))
          .filter((n) => n !== null && n !== current),
      );
      const { added, failed } = addSavedSchedules(matching);
      const parts: string[] = [];
      if (added.length) {
        const best = Math.max(...added.map((a) => a.score));
        parts.push(`Loaded ${added.length}, rescored (best ${best}).`);
      } else if (matching.length) {
        parts.push(`All ${matching.length} matching schedules already loaded.`);
      } else {
        parts.push("No saved schedules match the current students and activities.");
      }
      if (otherSizes.size) {
        const n = other.length - mismatchedSameSize.length;
        parts.push(
          `${n} saved for ${Array.from(otherSizes).join(" or ")} students (${current} loaded now; check "Include students w/ no preferences").`,
        );
      }
      loadBuildMessage = parts.join(" ");
      if (failed.length) {
        loadBuildError = `${failed.length} saved schedule${failed.length == 1 ? "" : "s"} could not be read: ${failed[0]}`;
      }
    } catch (e) {
      loadBuildError = `Could not read build data: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      loadBuildBusy = false;
    }
  };

  const loadMismatchedAnyway = () => {
    const { added, failed } = addSavedSchedules(mismatchedSameSize);
    mismatchedSameSize = [];
    loadBuildMessage = added.length
      ? `Loaded ${added.length} more, rescored against current preferences (best score ${Math.max(...added.map((a) => a.score))}).`
      : "Nothing new to load.";
    if (failed.length) {
      loadBuildError = `${failed.length} saved schedule${failed.length == 1 ? "" : "s"} could not be read: ${failed[0]}`;
    }
  };

  const writeScheduleToSheet = async (schedInfo: ScheduleInfo) => {
    if (!schedInfo?.schedule) return;
    writeScheduleBusy = "Writing schedule...";
    writeScheduleInProgress = true;
    try {
      await GoogleAppsScript.writeSchedule(schedInfo.schedule);
    } finally {
      writeScheduleInProgress = false;
      writeScheduleBusy = "";
    }
  };
</script>

{#if data}
  <div
    style:--accordion-summary-bg="var(--material-color-blue-grey-100)"
    style:--accordion-summary-fg="var(--material-color-blue-grey-900)"
    style:--accordion-summary-open-bg="var(--material-color-blue-grey-800)"
    style:--accordion-summary-open-fg="var(--material-color-blue-grey-50)"
  >
    {#if rescoreNote}
      <p class="rescore-note" aria-live="polite">
        {rescoreNote}
        <button aria-label="Dismiss" on:click={() => (rescoreNote = "")}>×</button>
      </p>
    {/if}
    <TabBar>
      <TabItem active={tab == "auto"} on:click={() => (tab = "auto")}
        >Auto</TabItem
      >
      <TabItem active={tab == "build"} on:click={() => (tab = "build")}
        >Build</TabItem
      >
      <TabItem active={tab == "explore"} on:click={() => (tab = "explore")}
        >Explore</TabItem
      >
      <TabItem active={tab == "load"} on:click={() => (tab = "load")}
        >Load</TabItem
      >
      <TabItem active={tab == "save"} on:click={() => (tab = "save")}
        >Save</TabItem
      >
    </TabBar>
    <div class="content" class:visible={tab == "load"}>
      <Button disabled={loadBuildBusy} on:click={loadBuildData}
        >Load Build Data</Button
      >
      {#if loadBuildBusy}
        <Progress state="inprogress" indeterminate={true}>
          Reading saved schedules…
        </Progress>
      {/if}
      {#if loadBuildMessage}<p aria-live="polite">{loadBuildMessage}</p>{/if}
      {#if loadBuildError}<p role="alert">{loadBuildError}</p>{/if}
      {#if mismatchedSameSize.length}
        <p>
          {mismatchedSameSize.length} older or mismatched saves have the same
          number of students. Loading them is safe only if the student and
          activity names haven't changed.
        </p>
        <Button on:click={loadMismatchedAnyway}>Load them anyway</Button>
      {/if}
    </div>
    <div class="content" class:visible={tab == "save"}>
      <Button
        disabled={saveBuildInProgress}
        on:click={async () => {
          saveBuildBusy = "Saving build data...";
          saveBuildInProgress = true;
          saveBuildCancel = false;
          // Save the best half, in batches of 200.
          let bestHalf = [...schedules]
            .sort((a, b) => b.score - a.score)
            .slice(0, Math.ceil(schedules.length / 2));
          const toSave = bestHalf.length;
          const bestScore = bestHalf[0]?.score;
          saveBuildTotal = Math.ceil(bestHalf.length / 200);
          saveBuildProgress = 0;
          let saved = 0;
          try {
            while (bestHalf.length) {
              if (saveBuildCancel) {
                break;
              }
              const batch = bestHalf.splice(0, 200);
              await GoogleAppsScript.writeBuildData(batch, data);
              saved += batch.length;
              saveBuildProgress += 1;
            }
            saveBuildBusy = saveBuildCancel
              ? `Save stopped after ${saved} of ${toSave} schedules.`
              : `Saved the best ${saved} schedules (best score ${bestScore}).`;
          } catch (e) {
            saveBuildBusy = `Save failed after ${saved} of ${toSave} schedules: ${e instanceof Error ? e.message : String(e)}`;
          } finally {
            saveBuildInProgress = false;
            saveBuildProgress = 0;
            saveBuildTotal = 0;
          }
        }}>Save Build Data</Button
      >
      {#if saveBuildInProgress}
        <Progress
          state="inprogress"
          indeterminate={!saveBuildTotal}
          max={saveBuildTotal}
          value={saveBuildProgress}
        >
          {saveBuildBusy}
        </Progress>
        <Button on:click={() => (saveBuildCancel = true)}>Stop</Button>
      {:else if saveBuildBusy}
        <div>{saveBuildBusy}</div>
      {/if}
    </div>
    <div class="content" class:visible={tab == "auto"}>
      <FindBest
        {schedulerData}
        {getWorkerUrl}
        startSchedule={bestSchedule}
        {addSchedule}
        onWrite={writeScheduleToSheet}
      />
      <AutoBuild
        {stopWorker}
        {worker}
        initializeWorker={initializeWorkerIfNeeded}
        {schedulerData}
        {schedules}
        {bestSchedule}
        {mostRecentSchedule}
        {rounds}
        {lastWorkerState}
        {clusters}
        onExplore={() => (tab = "explore")}
        onWrite={writeScheduleToSheet}
      />
    </div>
    <div class="content" class:visible={tab == "build"}>
      {#if schedules.length}
        <LatestSchedules
          {schedules}
          {clusters}
          {mostRecentSchedule}
          {bestSchedule}
          {improveSchedule}
        />
      {/if}
      <Accordion highlanderMode={false}>
        <BuildProgress {workerIds} {workerMessages} {stopWorker}
        ></BuildProgress>
        <b>{schedules.length} Total Schedules ({clusterMap.size} clusters)</b>
        {#if schedules.length}
          <Clusterer
            data={schedulerData}
            {schedules}
            {clusterMap}
            {setClusterMap}
            {setClusters}
            {worker}
            {clusters}
          ></Clusterer>
        {/if}
        <FormItem --margin-bottom="1rem">
          <span slot="label">Rounds</span>
          <input type="number" bind:value={rounds} />
        </FormItem>
        <ScheduleGenerator
          data={schedulerData}
          {worker}
          initializeWorker={initializeWorkerIfNeeded}
          setMessage={setWorkerMessage}
          {rounds}
        />
        <ScheduleEvolver
          data={schedulerData}
          {worker}
          setMessage={setWorkerMessage}
          {rounds}
          {schedules}
          {clusters}
          {evolveScheduleGroup}
        />
        <details on:click|stopPropagation>
          <summary>Prune</summary>
          <FormItem>
            <span slot="label">Drop bottom %</span>
            <input
              type="number"
              min="0"
              max="100"
              bind:value={pruneBottomPercent}
            />
          </FormItem>
          <FormItem>
            <span slot="label">Keep random % of dropped</span>
            <input
              type="number"
              min="0"
              max="100"
              bind:value={keepRandomPercent}
            />
          </FormItem>
          <Button disabled={schedules.length < 2} on:click={pruneSchedules}
            >Prune Schedules</Button
          >
        </details>
        {#if schedules.length}
          <ScheduleImprover
            {improveSchedule}
            {schedules}
            {clusters}
            {mostRecentSchedule}
            {bestSchedule}
          />
        {/if}
      </Accordion>
    </div>
    <div class="content" class:visible={tab == "explore"}>
      {#if writeScheduleBusy}
        <Progress state="inprogress" indeterminate={writeScheduleInProgress}>
          {writeScheduleBusy}
        </Progress>
      {/if}
      <BuildExplorer
        data={schedulerData}
        {schedules}
        {bestSchedule}
        {clusterMap}
        {clusters}
        onEvolve={evolveScheduleGroup}
        onImprove={improveSchedule}
        onWrite={writeScheduleToSheet}
      />
    </div>
  </div>
{/if}

<style>
  .rescore-note {
    font-size: 12px;
    margin: 0 0 0.5em;
  }
  .rescore-note button {
    border: none;
    background: none;
    cursor: pointer;
  }
  .content {
    display: none;
  }
  .visible {
    display: block;
  }
</style>
