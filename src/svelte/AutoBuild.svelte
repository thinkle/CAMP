<script lang="ts">
  import { Button } from "contain-css-svelte";
  import type { WorkerLike } from "./lib/workerPool";
  import type { ScheduleInfo } from "../types";
  export let worker: WorkerLike;
  export let bestSchedule: ScheduleInfo;
  export let mostRecentSchedule: ScheduleInfo;
  export let lastWorkerState: {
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

  let lastBestId = "";
  let lastImprovementTime: Date | null = null;
  let lastScheduleTime: Date | null = null;
  $: if (bestSchedule && bestSchedule.id !== lastBestId) {
    lastBestId = bestSchedule.id;
    lastImprovementTime = new Date();
  }
  $: if (mostRecentSchedule) {
    lastScheduleTime = new Date();
  }
</script>

<div>
  <Button primary>Auto-Build!</Button>
  <Button>Stop</Button>
</div>
<div class="messages">
  Last Improvement: {lastImprovementTime
    ? lastImprovementTime.toLocaleTimeString()
    : "N/A"}
  <br />
  Last Schedule Evaluated: {lastScheduleTime
    ? lastScheduleTime.toLocaleTimeString()
    : "N/A"}
  <br />
  Last Worker State: {JSON.stringify(lastWorkerState)}
</div>
