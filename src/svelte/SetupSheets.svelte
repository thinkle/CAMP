<script lang="ts">
  import { GoogleAppsScript } from "./gasApi";

  import { Button, Checkbox, FormItem } from "contain-css-svelte";

  let inSetupMode = false;
  let npeers = 4;
  let activityPrefSlots = 4;
  let activityCount = 30;
  let peerOnlyMode = false;
  let lastActivityPrefSlots = activityPrefSlots;
  let prevPeerOnlyMode = peerOnlyMode;

  // Track the most recent non-zero activity slot count while peer-only mode is disabled.
  $: if (!peerOnlyMode && activityPrefSlots > 0) {
    lastActivityPrefSlots = activityPrefSlots;
  }

  // When peer-only mode toggles, force activity slots to zero and restore on exit.
  $: if (peerOnlyMode !== prevPeerOnlyMode) {
    if (peerOnlyMode) {
      if (activityPrefSlots > 0) {
        lastActivityPrefSlots = activityPrefSlots;
      }
      activityPrefSlots = 0;
    } else if (activityPrefSlots === 0 && lastActivityPrefSlots > 0) {
      activityPrefSlots = lastActivityPrefSlots;
    }
    prevPeerOnlyMode = peerOnlyMode;
  }
  let state: "idle" | "running" | "done" = "idle";
  let error = "";
  const doPrefs = async () => {
    state = "running";
    try {
      await GoogleAppsScript.setupPreferencesSheet(activityPrefSlots, npeers);
    } catch (e) {
      error = e;
    }
    state = "done";
  };
  const doUniversalPrefs = async () => {
    state = "running";
    try {
      await GoogleAppsScript.getUniversalPrefsSheet();
    } catch (e) {
      error = e;
    }
    state = "done";
  };

  const doGroups = async () => {
    state = "running";
    try {
      await GoogleAppsScript.setupGroupsSheets();
    } catch (e) {
      error = e;
    }
    state = "done";
  };

  const doActivities = async () => {
    state = "running";
    try {
      await GoogleAppsScript.setupActivitiesSheet();
    } catch (e) {
      error = e;
    }
    state = "done";
  };

  const addMockData = async () => {
    state = "running";
    try {
      await GoogleAppsScript.addMockData(
        activityPrefSlots,
        npeers,
        400,
        activityCount
      );
    } catch (e) {
      error = e;
    }
    state = "done";
  };
</script>

<Checkbox bind:checked={inSetupMode}>Setup Sheets</Checkbox>
{#if inSetupMode}
  <h2>Setup Sheet</h2>
  <div style="display:flex; flex-direction: row; align-items: center">
    <FormItem>
      <span slot="label"># Peers</span>
      <input type="number" min="0" bind:value={npeers} />
    </FormItem>
    <FormItem>
      <span slot="label"># Activity Pref Slots</span>
      <input
        type="number"
        min="0"
        bind:value={activityPrefSlots}
        disabled={peerOnlyMode}
      />
    </FormItem>
  </div>
  <FormItem>
    <Checkbox bind:checked={peerOnlyMode}
      >Peer-only mode (ignore activities)</Checkbox
    >
    <p slot="after">
      When enabled, students won't register activity preferences—only peer
      preferences are gathered.
    </p>
  </FormItem>
  <FormItem>
    <span slot="label"># Activities / Cabins</span>
    <input type="number" min="1" max="200" bind:value={activityCount} />
  </FormItem>
  <FormItem>
    <Button disabled={state == "running"} primary on:click={doActivities}>
      Setup Activities Sheet!
    </Button>
  </FormItem>
  <p>For the list of activities & their max roster sizes (capacity).</p>
  <FormItem>
    <Button disabled={state == "running"} primary on:click={doPrefs}
      >Setup Preferences Sheet!</Button
    >
  </FormItem>
  <p>For the list of students & their peer & activity preferences.</p>
  <FormItem>
    <Button disabled={state == "running"} primary on:click={doUniversalPrefs}
      >Set Up Universal Prefs Sheet</Button
    >
    <p>
      For default values for all students who don't specify an activity -- let's
      you say that certain activities should be preferred or not preferred for
      students who don't sign up for them.
    </p>
  </FormItem>
  <FormItem>
    <Button disabled={state == "running"} primary on:click={doGroups}
      >Set Up Groups Sheets</Button
    >
    <p>
      Adds "Groups" (student | group) and "Group Preferences" (group | activity
      | weight | mode). <b>override</b> replaces a student's own weight even for
      an activity they asked for (e.g. -50000 to ban off-campus trips);
      <b>default</b> applies only to activities the student didn't list (e.g.
      senior fallbacks). Optional: without these sheets nothing changes.
    </p>
  </FormItem>
  <FormItem>
    <Button disabled={state == "running"} on:click={addMockData}
      >Populate with Mock Data
    </Button>
  </FormItem>

  {#if state == "running"}
    <p>One sec...</p>
  {:else if error}
    <p>Oops!</p>
    {JSON.stringify(error)}
  {:else if state == "done"}
    <p>Done!</p>
  {/if}
{/if}

<style>
</style>
