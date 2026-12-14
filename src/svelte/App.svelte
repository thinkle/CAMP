<script lang="ts">
  import Progress from "./Progress.svelte";
  import WorkerManager from "./WorkerManager.svelte";

  import DataPreview from "./DataPreview.svelte";

  import type { PreferenceData, PreferenceMode } from "./../types.ts";
  import SetupSheets from "./SetupSheets.svelte";
  import { buildLabel } from "../buildInfo";

  import { GoogleAppsScript } from "./gasApi";
import { validateData } from "../scheduler/utils/validateData";
  import {
    Bar,
    Button,
    Container,
    Accordion,
    TextLayout,
    Checkbox,
  } from "contain-css-svelte";
  import "contain-css-svelte/vars/defaults.css";
  import "contain-css-svelte/vars/themes/light.css";
  import "contain-css-svelte/vars/themes/typography-airy.css";
  import { onMount } from "svelte";

  let data: PreferenceData | null = null;
  let preferenceMode: PreferenceMode | null = null;
  let dataWarnings: string[] = [];
  let warningItems: { id: string; message: string; details: string[] }[] = [];
  let dismissedWarnings = new Set<string>();

  const buildWarningItems = (warnings: string[]) => {
    const items: { id: string; message: string; details: string[] }[] = [];
    let counter = 0;
    for (const warning of warnings) {
      const trimmed = warning.trim();
      if (!trimmed) {
        continue;
      }
      const exampleMatch = trimmed.match(/^(.*)\\s*\\(examples\\)\\s*(.*)$/i);
      if (exampleMatch) {
        const prefix = exampleMatch[1].trim();
        const detail = exampleMatch[2].trim();
        let targetIndex = -1;
        for (let i = items.length - 1; i >= 0; i--) {
          if (items[i].message.startsWith(prefix)) {
            targetIndex = i;
            break;
          }
        }
        if (targetIndex === -1) {
          items.push({
            id: `warning-${counter++}`,
            message: prefix,
            details: detail ? [detail] : [],
          });
        } else if (detail) {
          items[targetIndex].details.push(detail);
        }
        continue;
      }
      items.push({
        id: `warning-${counter++}`,
        message: trimmed,
        details: [],
      });
    }
    return items;
  };

  const dismissWarning = (id: string) => {
    const next = new Set(dismissedWarnings);
    next.add(id);
    dismissedWarnings = next;
  };

  const readData = async () => {
    loadingFromSheets = true;
    data = await GoogleAppsScript.readData(keepEmpty);
    preferenceMode = data.preferenceMode;
    // Combine server-side warnings with client-side validation
    const serverWarnings = data.warnings ?? [];
    const validationWarnings = validateData(data.activities, data.studentPreferences);
    const validationMessages = validationWarnings.map(
      (w) => `[${w.severity.toUpperCase()}] ${w.message}`
    );
    dataWarnings = [...serverWarnings, ...validationMessages];
    warningItems = buildWarningItems(dataWarnings);
    dismissedWarnings = new Set();
    console.log("CAMP_PREFERENCE_DATA", data);
    loadingFromSheets = false;
  };
  let loadingFromSheets = false;
  let sheetsReady = false;
  let keepEmpty = false;
  onMount(async () => {
    sheetsReady = await GoogleAppsScript.areDataSheetsSetup();
  });
  import img from "../../public/camp-logo-96-transparent.png";
</script>

<Container
  --container-max-width="283px"
  height="calc(100vh - 8px)"
  --font-size="14px"
  --gap="2px"
  --padding="4px 2px"
  --border-radius="0"
>
  <img alt="CAMP" src={img} class="logo" />
  <h2>The Companion & Activity Matching Planner</h2>

  <Accordion highlanderMode={true}>
    <details open={!sheetsReady}>
      <summary>Set-Up Sheets</summary>
      <SetupSheets></SetupSheets>
    </details>
    <details open={sheetsReady}>
      <summary>Load from Sheets</summary>
      <Checkbox bind:checked={keepEmpty}>Include students w/ no preferences</Checkbox
      >
      <Button disabled={loadingFromSheets} on:click={readData} primary
        >Load Preferences</Button
      >
      {#if loadingFromSheets}
        <Progress state="inprogress">Loading data from Google Sheets</Progress>
      {/if}
      {#if warningItems.length}
        <div class="warning-block">
          <b>Data warnings:</b>
          <ul class="warning-list">
            {#each warningItems as warning (warning.id)}
              {#if !dismissedWarnings.has(warning.id)}
                <li class="warning-item">
                  <div class="warning-header">
                    <span>{warning.message}</span>
                    <button
                      class="warning-dismiss"
                      type="button"
                      aria-label="Dismiss warning"
                      on:click={() => dismissWarning(warning.id)}
                    >
                      ×
                    </button>
                  </div>
                  {#if warning.details.length}
                    <details class="warning-details">
                      <summary>Details</summary>
                      <ul>
                        {#each warning.details as detail}
                          <li>{detail}</li>
                        {/each}
                      </ul>
                    </details>
                  {/if}
                </li>
              {/if}
            {/each}
          </ul>
        </div>
      {/if}
      {#if data}
        <p class="gray">
          Scheduling mode:
          {preferenceMode === "peer-only"
            ? "Peer-only (ignore activity preferences)"
            : "Activities + Peers"}
        </p>
      {/if}
      <DataPreview {data}></DataPreview>
    </details>
    <details>
      <summary>Build Schedule</summary>
      <WorkerManager {data}></WorkerManager>
    </details>
  </Accordion>

  <!-- <SchedulePreview {data} {schedule}></SchedulePreview> -->

  <div class="footer">
    <span class="gray">
      Created with
      <a
        target="_blank"
        href="https://github.com/thinkle/Google-Apps-Script-Svelte-Starter"
      >
        Google Apps Script + Svelte Starter Kit
      </a>
      by
      <a target="_blank" href="https://www.tomhinkle.net"> Tom Hinkle </a>
    </span>
    <span class="gray build">Build {buildLabel}</span>
  </div>
</Container>

<style>
  h2 {
    font-size: 0.8rem !important;
    text-align: center !important;
    font-variant: small-caps !important;
  }
  h1 {
    text-align: center !important;
    vertical-align: middle;
    font-size: 48px;
  }
  .footer {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    align-items: center;
  }
  .warning-block {
    border: 1px solid #b00020;
    background: #fff5f6;
    color: #6a0020;
    padding: 0.5rem;
    border-radius: 4px;
    margin: 0.5rem 0;
    font-size: 0.75rem;
  }
  .warning-block ul {
    margin: 0.25rem 0 0 1rem;
    padding: 0;
  }
  .warning-block li {
    margin: 0.1rem 0;
  }
  .warning-list {
    list-style: none;
    margin: 0.25rem 0 0;
    padding: 0;
  }
  .warning-item {
    margin: 0.25rem 0;
  }
  .warning-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .warning-dismiss {
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 0.9rem;
    cursor: pointer;
    padding: 0 0.25rem;
  }
  .warning-dismiss:hover {
    opacity: 0.7;
  }
  .warning-details {
    margin-top: 0.25rem;
  }
  .warning-details summary {
    cursor: pointer;
  }
  .build {
    font-size: 0.7rem;
  }
  .logo {
    margin: auto;
    width: 96px;
    display: block;
  }
</style>
