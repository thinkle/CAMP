import { idToSchedule } from "../scheduler";
import type { Activity, PreferenceData, Schedule, ScheduleInfo } from "../types";
import { readData } from "./readData";
import {
  getBuildSheet,
  SCORE_HEADER,
  ID_HEADER,
  ALG_HEADER,
  GEN_HEADER,
  setupBuildSheet,
  HASH_HEADER,
} from "./setupSheets";

export function readRawBuildData(): {
  id: string;
  score: number;
  alg: string;
  generation: number;
  hash: string;
}[] {
  let sheet = getBuildSheet();
  let data = sheet.getDataRange().getValues();
  let headers = data[0];
  let scoreIndex = headers.indexOf(SCORE_HEADER);
  let idIndex = headers.indexOf(ID_HEADER);
  let algIndex = headers.indexOf(ALG_HEADER);
  let genIndex = headers.indexOf(GEN_HEADER);
  let hashIndex = headers.indexOf(HASH_HEADER);
  let schedules = [];
  for (let i = 1; i < data.length; i++) {
    let row = data[i];
    let id = row[idIndex];
    let score = row[scoreIndex];
    let alg = row[algIndex];
    let hash = row[hashIndex];
    let generation = row[genIndex];
    schedules.push({ id, score, alg, generation, hash });
  }
  return schedules;
}

export type SavedScheduleRow = Partial<ScheduleInfo> & {
  /** True when the row was saved from the same preference data as now. */
  hashMatch: boolean;
};

/* Returns every saved row, flagged with whether it was saved from the same
preference data as `preferenceData`. The client decides what to do with
rows that don't match (and explains why), instead of them silently vanishing. */
export function readBuildData(
  preferenceData: PreferenceData
): SavedScheduleRow[] {
  const targetHash = computeHash(preferenceData);
  const rows: SavedScheduleRow[] = [];
  const seen = new Set<string>();
  for (let { id, score, alg, generation, hash } of readRawBuildData()) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    // Partial schedule information; the client decodes the full schedule.
    rows.push({ id, score, alg, generation, invalid: "", hashMatch: hash === targetHash });
  }
  return rows;
}

/* Saved schedule IDs record each student's activity by position in the
sorted student and activity lists, so a saved schedule can be read back only
while those lists are the same. That is all this hash covers: names, not
weights or scoring settings. Loaded schedules are rescored against the
current preferences anyway, so changing weights doesn't strand them.

(It used to hash the whole PreferenceData, including objects whose key order
isn't preserved on the way from the sidebar to Apps Script, so the hash
changed from call to call and saved schedules never matched.) */
function computeHash(preferenceData: PreferenceData) {
  const students = preferenceData.studentPreferences
    .map((s) => String(s.identifier))
    .sort();
  const activities = preferenceData.activities
    .map((a) => String(a.activity))
    .sort();
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify({ students, activities })
  );
  return digest
    .map((byte) => ((byte + 256) % 256).toString(16).padStart(2, "0"))
    .join("");
}

export function writeBuildData(
  schedules: ScheduleInfo[],
  preferenceData: PreferenceData
) {
  let hash = computeHash(preferenceData);
  let sheet = getBuildSheet();
  let data = schedules.map((s) => [s.score, s.generation, s.alg, s.id, hash]);
  let existingData = readRawBuildData();
  let existingIds = new Set();
  for (let s of existingData) {
    existingIds.add(s.id);
  }
  let newData = data.filter((d) => {
    if (existingIds.has(d[3])) return false;
    existingIds.add(d[3]); // also drop duplicates within this batch
    return true;
  });
  if (newData.length > 0) {
    sheet
      .getRange(existingData.length + 2, 1, newData.length, newData[0].length)
      .setValues(newData);
  }
}

export function clearBuildData() {
  let sheet = getBuildSheet();
  sheet.clear();
  setupBuildSheet(sheet);
}
