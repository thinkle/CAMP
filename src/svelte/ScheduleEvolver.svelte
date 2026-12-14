<script lang="ts">
  import {
    Accordion,
    Button,
    Select,
    FormItem,
    Card,
    Column,
  } from "contain-css-svelte";

  import type {
    PreferenceData,
    ScheduleInfo,
    ClusterInfo,
  } from "./../types.ts";
  import type { WorkerLike } from "./lib/workerPool";
  import { SEARCH_ACTIONS } from "./lib/searchActions";
  import {
    selectSmatteringOfTopSchedules,
    selectUnexploredCluster,
    selectSmallClustersForCrossbreeding,
  } from "./lib/evolveHelper";

  export let data: PreferenceData | null = null;

  export let worker: WorkerLike | null = null;
  export let setMessage: (message: string) => void;
  export let rounds: number;
  export let schedules: ScheduleInfo[] = [];
  export let clusters: ClusterInfo[];
  export let evolveScheduleGroup: (population: ScheduleInfo[]) => void;

  // Evolve schedules
  const evolveSmatteringOfTopSchedules = () => {
    if (schedules.length <= 2) return;
    const selection = selectSmatteringOfTopSchedules(schedules);
    evolveScheduleGroup(selection);
  };

  // Select an unexplored cluster and evolve it
  function evolveUnexploredCluster() {
    if (!clusters.length) return;
    const schedulesToEvolve = selectUnexploredCluster(clusters);
    if (schedulesToEvolve.length > 0) {
      evolveScheduleGroup(schedulesToEvolve);
    }
  }

  function crossbreedSmallClusters(numClusters = 5) {
    if (clusters.length < 2) return;
    const schedulesToCross = selectSmallClustersForCrossbreeding(
      clusters,
      numClusters,
    );
    if (schedulesToCross.length > 0) {
      evolveScheduleGroup(schedulesToCross);
    }
  }
</script>

<details on:click>
  <summary>Schedule Evolver</summary>
  <Button
    disabled={schedules.length < 4}
    on:click={() => evolveSmatteringOfTopSchedules()}
  >
    {SEARCH_ACTIONS.smattering}
  </Button>
  <Button
    disabled={schedules.length < 4 || clusters.length < 2}
    on:click={evolveUnexploredCluster}
  >
    {SEARCH_ACTIONS.unexplored}
  </Button>
  <Button
    disabled={schedules.length < 4 || clusters.length < 2}
    on:click={() => crossbreedSmallClusters()}
  >
    {SEARCH_ACTIONS.crossbreed}
  </Button>
</details>
