<script lang="ts">
  import Progress from "./Progress.svelte";
  import SimilarityIndicator from "./SimilarityIndicator.svelte";
  import type { Similarity } from "./../scheduler/hillclimbing/compareSchedules.ts";
  import { Button } from "contain-css-svelte";

  import type { ClusterInfo, ScheduleInfo } from "./../types.ts";
  import { GoogleAppsScript } from "./gasApi.js";
  export let schedule: ScheduleInfo;
  export let comparison: Similarity | undefined = undefined;
  export let clusters: ClusterInfo[] | undefined = undefined;
  let timestamp = new Date().getTime();
  let lastId = null;
  let writeBusy = false;
  let writeMessage = "";

  const writeSchedule = async () => {
    if (!schedule?.schedule) return;
    writeBusy = true;
    writeMessage = "Writing schedule...";
    try {
      await GoogleAppsScript.writeSchedule(schedule.schedule);
    } finally {
      writeBusy = false;
      writeMessage = "";
    }
  };

  function updateTimestamp(id: string) {
    if (id !== lastId) {
      timestamp = new Date().getTime();
      lastId = id;
    }
  }

  $: updateTimestamp(schedule.id);
</script>

<table>
  <tr>
    <th>Score</th>
    <td>{schedule.score}</td>
  </tr>
  <tr>
    <th>Algorithm</th>
    <td>{schedule.alg}</td>
  </tr>
  {#if clusters && clusters.length}
    {#each clusters as cluster}
      {#if cluster.infoSet.has(schedule)}
        <tr>
          <th>Cluster</th>
          <td>{cluster.name}</td>
        </tr>
      {/if}
    {/each}
  {/if}
  <tr>
    <th>Generation</th>
    <td>{schedule.generation}</td>
  </tr>
  <tr>
    <th>Generated at</th>
    <td>{new Date(timestamp).toLocaleTimeString()}</td>
  </tr>
  <tr>
    <th>Write Schedule?</th>
    <td
      ><Button
        disabled={writeBusy}
        on:click={writeSchedule}
        >Write Schedule</Button
      ></td
    >
  </tr>
  {#if writeMessage}
    <tr>
      <th>Status</th>
      <td>
        <Progress state="inprogress" indeterminate={true}>
          {writeMessage}
        </Progress>
      </td>
    </tr>
  {/if}
  {#if comparison}
    <tr>
      <th>Similarity to Best</th>
      <td>
        <SimilarityIndicator similarity={comparison}></SimilarityIndicator>
      </td>
    </tr>
  {/if}
</table>
