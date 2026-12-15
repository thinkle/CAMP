/* Export all functions you'll want to call with 
google.script.run here -- this will allow our type
definition magic to work, so in your svelte side code
you get clean autocomplete for google.script.run */

import { activitySheetName, preferenceSheetName } from "./constants";
export { getUniversalPrefsSheet } from "./setupSheets";

export { writeSchedule } from "./setSchedule";

export { writeComparison, addToComparison } from "./compareSheet";

export { readBuildData, writeBuildData, clearBuildData } from "./buildData";

export { readData } from "./readData";

export { addMockData } from "./mockData";

export {
  setupPreferencesSheet,
  setupActivitiesSheet,
  setupGroupsSheets,
} from "./setupSheets";

export function areDataSheetsSetup() {
  let ss = SpreadsheetApp.getActiveSpreadsheet();
  let preferenceSheet = ss.getSheetByName(preferenceSheetName);
  let activitySheet = ss.getSheetByName(activitySheetName);
  return preferenceSheet && activitySheet;
}

export function doSomething() {
  return 10;
}

// The "Find best" solver's WebAssembly, gzipped and base64-encoded at build
// time (vite.config.worker.ts), so the add-on needs nothing from the web.
export function getSolverWasm() {
  return HtmlService.createHtmlOutputFromFile("highs.wasm.html").getContent();
}

export function getWorkerScript() {
  const scriptContent =
    HtmlService.createHtmlOutputFromFile("worker.js.html").getContent();
  return ContentService.createTextOutput(scriptContent).getContent();
}
