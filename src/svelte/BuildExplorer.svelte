<script lang="ts">
  import SimilarityIndicator from "./SimilarityIndicator.svelte";

  import {
    compareSchedules,
    type Similarity,
  } from "../scheduler/hillclimbing/compareSchedules";

  import {
    Button,
    Bar,
    Select,
    TabBar,
    TabItem,
    Progress,
    FormItem,
    MiniButton,
    Table,
    Checkbox,
    Tooltip,
  } from "contain-css-svelte";

  import type {
    PreferenceData,
    ScheduleInfo,
    WorkerMessage,
    Schedule,
  } from "./../types.ts";
  import type { FamilyClusters } from "../scheduler/hillclimbing/clusterSchedules";
  import { GoogleAppsScript } from "./gasApi";
  import { addToCompare } from "./lib/compare";
  import {
    summarizeSchedule,
    describeDifference,
    differenceDetails,
    shortName,
    shortActivity,
    type ScheduleSummary,
  } from "../scheduler/scoring/compareTable";

  export let data: PreferenceData | null = null;
  export let bestSchedule: ScheduleInfo;
  export let schedules: ScheduleInfo[] = [];
  export let scheduleView: ScheduleInfo[] = [];
  export let onEvolve: (scheduleSet) => void;
  export let onImprove: (schedule) => void;
  export let onWrite: (schedule) => void;
  export let clusterMap: FamilyClusters;
  type ClusterInfo = {
    reference: Schedule;
    set: Set<Schedule>;
    infoSet: Set<ScheduleInfo>;
    avgScore: Number;
    bestScore: Number;
    bestSchedule: ScheduleInfo;
    name: string;
  };

  export let clusters: ClusterInfo[] = [];
  let theClusterName: string;
  let theCluster: ClusterInfo;
  $: {
    if (theClusterName) {
      theCluster = clusters.find((c) => c.name === theClusterName);
    }
  }

  let sortMode: "best" | "distant" | "random" | "random-top" | "cluster" =
    "best";
  let sortedSchedules = [...schedules];

  function shuffle(array) {
    let currentIndex = array.length,
      randomIndex;

    // While there remain elements to shuffle...
    while (currentIndex != 0) {
      // Pick a remaining element...
      randomIndex = Math.floor(Math.random() * currentIndex);
      currentIndex--;

      // And swap it with the current element.
      [array[currentIndex], array[randomIndex]] = [
        array[randomIndex],
        array[currentIndex],
      ];
    }

    return array;
  }

  function sortByScore(a, b) {
    return b.score - a.score;
  }

  $: {
    if (sortMode == "random-top") {
      sortedSchedules = shuffle(
        [...schedules]
          .sort(sortByScore)
          .slice(0, Math.floor(schedules.length / 4))
      );
    } else if (sortMode == "random") {
      sortedSchedules = shuffle([...schedules]);
    } else if (sortMode == "best") {
      sortedSchedules = [...schedules].sort(sortByScore);
    } else if (sortMode == "cluster") {
      if (theCluster && theCluster.infoSet) {
        sortedSchedules = [...theCluster.infoSet].sort(sortByScore);
      }
    }
  }

  let cache = new Map();

  function cachingCompare(a: ScheduleInfo, b: ScheduleInfo) {
    if (a === b) return 1;
    let key = a.id + "-" + b.id;
    if (a.id < b.id) {
      key = b.id + "-" + a.id;
    }
    if (cache.has(key)) {
      return cache.get(key);
    } else {
      let similarity = compareSchedules(a.schedule, b.schedule);
      cache.set(key, similarity);
      return similarity;
    }
  }

  function calculateDifferenceGrid(ss: ScheduleInfo[]): Similarity[][] {
    let grid: Similarity[][] = [];
    for (let i = 0; i < ss.length; i++) {
      grid[i] = [];
      for (let j = 0; j <= i; j++) {
        if (i === j) {
          grid[i][j] = {
            assignmentSimilarity: 1,
            cohortSimilarity: 1,
          }; // identical schedules
        } else {
          let similarity = cachingCompare(ss[i], ss[j]);
          grid[i][j] = similarity;
          grid[j][i] = similarity; // reuse the comparison result
        }
      }
    }
    return grid;
  }

  let n = 5;
  let page = 0;
  let pages = 1;
  let differenceGrid: Similarity[][] = [[]];
  $: pages = Math.floor(sortedSchedules.length / n);
  $: scheduleView = sortedSchedules.slice(page * n, (page + 1) * n);
  $: differenceGrid = calculateDifferenceGrid(scheduleView);
  let bestLabel = "⭐";
  let labels = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  let checked: string[] = [];
  let lastChecked: string | null = null;

  function toggleSchedule(id) {
    if (checked.indexOf(id) > -1) {
      checked = checked.filter((i) => i !== id);
      lastChecked = checked[checked.length - 1];
    } else {
      checked = [...checked, id];
      lastChecked = id;
    }
  }

  // ---- Hand placements (override column) a schedule doesn't follow ----
  // Only schedules made before those placements can miss them; new search
  // results always follow them.
  $: handPlaced = (data?.studentPreferences ?? []).filter((p) => p.fixed);
  $: missedOf = (info: ScheduleInfo): string[] => {
    if (!handPlaced.length) return [];
    const at = new Map(info.schedule.map((a) => [a.student, a.activity]));
    return handPlaced
      .filter((p) => at.has(p.identifier) && at.get(p.identifier) !== p.fixed)
      .map((p) => `${shortName(p.identifier)} → ${shortActivity(p.fixed!)}`);
  };

  // ---- "What's different" summaries ----
  let summaryCache = new Map<string, ScheduleSummary>();
  $: data, (summaryCache = new Map());
  const summaryOf = (info: ScheduleInfo): ScheduleSummary | null => {
    if (!data || !info) return null;
    let s = summaryCache.get(info.id);
    if (!s) {
      s = summarizeSchedule(
        info.schedule,
        data.studentPreferences,
        data.activities,
        data.scoringOptions,
      );
      summaryCache.set(info.id, s);
    }
    return s;
  };
  /** How `other` differs from `base`, in one line (for tooltips and the list). */
  const diffText = (base: ScheduleInfo, other: ScheduleInfo): string => {
    if (!base || !other || base === other) return "";
    const a = summaryOf(base);
    const b = summaryOf(other);
    return a && b ? describeDifference(a, b, data!.activities) : "";
  };
  let expanded: string | null = null;
  let adding = false;
  let addResult = "";
  $: expanded, (addResult = "");
  const detailsVsBest = (info: ScheduleInfo) => {
    const a = summaryOf(bestSchedule);
    const b = summaryOf(info);
    return a && b ? differenceDetails(a, b, data!.activities) : null;
  };
  let pickedSchedules: ScheduleInfo[] = [];
  $: pickedSchedules = checked
    .map((id) => schedules.find((s) => s.id === id))
    .filter(Boolean) as ScheduleInfo[];

  // Write the selected schedules side by side to the "Compare Schedules"
  // sheet, in the order they were ticked (the first is the baseline the
  // others are highlighted against).
  let comparing = false;
  let compareResult = "";
  const compareInSheet = async () => {
    const picked = checked
      .map((id) => schedules.find((s) => s.id === id))
      .filter(Boolean) as ScheduleInfo[];
    if (!picked.length || comparing) return;
    comparing = true;
    compareResult = "Writing comparison…";
    try {
      const r = await GoogleAppsScript.writeComparison(
        picked.map((s, i) => ({
          // Tick order, not the page letters (those change as you page).
          label: `#${i + 1}`,
          alg: s.alg,
          schedule: s.schedule,
        })),
      );
      compareResult = `Wrote ${picked.length} schedules; ${r.differing} students differ.`;
    } catch (e) {
      compareResult = `Compare failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      comparing = false;
    }
  };

  let mode: "clusters" | "schedules" = "schedules";
  let lastCheckedSchedule: ScheduleInfo | undefined;
  $: lastCheckedSchedule =
    lastChecked && schedules
      ? schedules.find(({ id }) => id === lastChecked)
      : undefined;
  $: if (schedules) {
    const idSet = new Set(schedules.map((s) => s.id));
    const nextChecked = checked.filter((id) => idSet.has(id));
    if (nextChecked.length !== checked.length) {
      checked = nextChecked;
    }
    if (lastChecked && !idSet.has(lastChecked)) {
      lastChecked = nextChecked.length ? nextChecked[nextChecked.length - 1] : null;
    }
    if (sortMode === "cluster" && (!clusters || clusters.length === 0)) {
      sortMode = "best";
    }
  }
</script>

<TabBar>
  <TabItem on:click={() => (mode = "schedules")} active={mode === "schedules"}
    >Schedules</TabItem
  >
  <TabItem on:click={() => (mode = "clusters")} active={mode === "clusters"}
    >Clusters</TabItem
  >
</TabBar>
{#if checked.length > 0}
  <Bar>
    {checked.length} selected
    <Button on:click={() => (checked = [])}>Clear</Button>
    <Button
      on:click={() =>
        onEvolve(schedules.filter(({ id }) => checked.includes(id)))}
      >Evolve Group</Button
    >
    <Button disabled={comparing} on:click={compareInSheet}
      >Compare in sheet</Button
    >
  </Bar>
  {#if compareResult}
    <div class="compare-result">{compareResult}</div>
  {/if}
{/if}
{#if mode === "schedules"}
  <Bar --select-width="120px">
    <Select bind:value={sortMode}>
      <option value="best">Best Schedules</option>
      <option value="random">Random</option>
      <option value="random-top">Random Top Quartile</option>
      <option value="cluster">By Cluster</option>
    </Select>
    <div style="display:flex;align-items:center">
      <MiniButton on:click={() => (page = 0)}>&lt;&lt;</MiniButton>
      <MiniButton on:click={() => (page = Math.max(0, page - 1))}
        >&lt;</MiniButton
      >
      <MiniButton on:click={() => (page = Math.min(page + 1, pages))}
        >&gt;</MiniButton
      >
      <MiniButton on:click={() => (page = pages)}>&gt;&gt;</MiniButton>
    </div>
  </Bar>
  {#if sortMode == "cluster"}
    <Bar>
      <Select bind:value={theClusterName}>
        {#each clusters as cluster, i}
          <option value={cluster.name}>
            {cluster.name.substring(0, 2)}
            {cluster.infoSet.size}
            +{cluster.bestScore}
          </option>
        {/each}
      </Select>
    </Bar>
  {/if}
  <Table>
    <tr>
      <th />
      <th>{bestLabel}</th>
      {#each labels.slice(0, n) as label}
        <th>{label}</th>
      {/each}
    </tr>
    {#each scheduleView as schedule, i (schedule.id)}
      <tr>
        <th>
          <div class="row-head">
          <button
            class="expander"
            aria-label="Details and actions"
            aria-expanded={expanded === schedule.id}
            on:click={() => (expanded = expanded === schedule.id ? null : schedule.id)}
            >{expanded === schedule.id ? "▾" : "▸"}</button
          >
          <Checkbox
            checked={checked.indexOf(schedule.id) > -1}
            on:change={() => {
              toggleSchedule(schedule.id);
            }}
          >
            {labels[i]}. {schedule.score}
          </Checkbox>
          </div>
          <div class="alg">{schedule.alg}</div>
          {#if missedOf(schedule).length}
            <Tooltip>
              <div class="missed">✋ Ignores {missedOf(schedule).length} hand placement{missedOf(schedule).length === 1 ? "" : "s"}</div>
              <div slot="tooltip" class="missed-tip">
                Made before these were placed by hand. Improve puts them in place.
                {#each missedOf(schedule) as m}<div>{m}</div>{/each}
              </div>
            </Tooltip>
          {/if}
        </th>
        <td>
          {#if schedule == bestSchedule}
            {bestLabel}
          {:else}
            <SimilarityIndicator
              similarity={cachingCompare(schedule, bestSchedule)}
              difference={`vs ⭐: ${diffText(bestSchedule, schedule)}`}
            />
          {/if}
        </td>
        {#each scheduleView as other, j}
          <td>
            {#if i === j}
              -
            {:else}
              <SimilarityIndicator
                similarity={differenceGrid[i][j]}
                difference={`${labels[i]} vs ${labels[j]}: ${diffText(other, schedule)}`}
              />
            {/if}
          </td>
        {/each}
      </tr>
      {#if expanded === schedule.id}
        <tr class="details">
          <td colspan={scheduleView.length + 2}>
            <div class="detail-actions">
              <Button on:click={() => onImprove(schedule)}>Improve</Button>
              <Button on:click={() => onWrite(schedule)}>Write to Sheet</Button>
              <Button
                disabled={adding}
                on:click={async () => {
                  adding = true;
                  addResult = await addToCompare(schedule);
                  adding = false;
                }}>Add to compare</Button
              >
            </div>
            {#if addResult}<div class="muted">{addResult}</div>{/if}
            {#if schedule === bestSchedule || !bestSchedule}
              <div class="muted">Best so far.</div>
            {:else}
              {@const d = detailsVsBest(schedule)}
              {#if d}
                <div>
                  <b>vs ⭐ best:</b>
                  {d.scoreDelta > 0 ? "+" : ""}{d.scoreDelta} · {d.moved} moved
                </div>
                {#if d.sizes.length || d.counts.length}
                  <table class="diff-table">
                    <tr><th></th><th>⭐</th><th>this</th></tr>
                    {#each d.sizes as c}
                      <tr>
                        <td>{c.name}</td>
                        <td class:closed={c.from === 0}>{c.from || "closed"}</td>
                        <td class:closed={c.to === 0}>{c.to || "closed"}</td>
                      </tr>
                    {/each}
                    {#each d.counts as c}
                      <tr class="count-row">
                        <td>{c.label}</td>
                        <td>{c.from}</td>
                        <td>{c.to}</td>
                      </tr>
                    {/each}
                  </table>
                {:else}
                  <div class="muted">Same sizes and choice counts.</div>
                {/if}
              {/if}
            {/if}
          </td>
        </tr>
      {/if}
    {/each}
  </Table>
{:else}
  <Bar>
    <Button
      on:click={() => {
        clusters.sort((a, b) => b.infoSet.size - a.infoSet.size);
        clusters = clusters;
      }}
    >
      Sort by Size
    </Button>
    <Button
      on:click={() => {
        clusters.sort((a, b) => b.bestScore - a.bestScore);
        clusters = clusters;
      }}
    >
      Sort by Score
    </Button>
  </Bar>
  <Table>
    <tr>
      <th>Cluster</th>
      <th># Scheds</th>
      <th>Best Score</th>
      <th />
    </tr>
    {#each clusters as cluster, i}
      <tr>
        <td>{cluster.name}</td>
        <td>{cluster.infoSet.size}</td>
        <td>{cluster.bestScore}</td>
        <td>
          <Button
            on:click={() => {
              theClusterName = cluster.name;
              sortMode = "cluster";
              mode = "schedules";
            }}>Explore</Button
          >
        </td>
      </tr>
    {/each}
  </Table>
{/if}

<style>
  .row-head {
    display: flex;
    align-items: center;
    white-space: nowrap;
  }
  .alg {
    font-size: 11px;
  }
  .missed {
    font-size: 11px;
    color: #a61c00;
    font-weight: normal;
  }
  .missed-tip {
    max-width: 16em;
    white-space: normal;
    font-weight: normal;
  }
  .expander {
    border: none;
    background: none;
    cursor: pointer;
    padding: 0 2px;
    font-size: 12px;
  }
  .details td {
    font-size: 12px;
    text-align: left;
  }
  .detail-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    margin-bottom: 0.25em;
  }
  .diff-table {
    margin-top: 0.25em;
    border-collapse: collapse;
  }
  .diff-table td,
  .diff-table th {
    padding: 1px 6px;
    border-bottom: 1px solid #ddd;
    text-align: right;
  }
  .diff-table td:first-child {
    text-align: left;
  }
  .diff-table .closed {
    color: #888;
  }
  .count-row td {
    font-style: italic;
  }
  .muted {
    opacity: 0.7;
  }
  .compare-result {
    font-size: 12px;
    margin: 0.25em 0 0.5em;
  }
  .progress {
    margin-bottom: 1rem;
  }
</style>
