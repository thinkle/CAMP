import type { Schedule } from "../types";
import { readData } from "./readData";
import { preparePreferencesForScheduling } from "../scheduler/utils/normalizePreferences";
import {
  buildCompareTables,
  readOverviewMadeBy,
  readRosterSchedules,
  sameSchedule,
  type SheetTable,
} from "../scheduler/scoring/compareTable";

export const COMPARE_ROSTERS_SHEET = "Compare Schedules - Rosters";
export const COMPARE_OVERVIEW_SHEET = "Compare Schedules - Overview";

/**
 * Write several schedules side by side to two sheets (replacing the previous
 * comparison in them) and switch to the rosters:
 *  - Rosters: one row per student, Activity | Score | Why per schedule, with
 *    a filter so it can be sorted by activity, and activity cells shaded by
 *    the student's score.
 *  - Overview: one column per schedule: totals, choices met, activity sizes.
 * Scores and explanations use the preferences currently on the sheets.
 */
export function writeComparison(
  schedules: { label: string; alg?: string; schedule: Schedule }[]
): { sheetName: string; students: number; differing: number } {
  if (!schedules.length) throw new Error("No schedules to compare.");
  const { studentPreferences, activities, scoringOptions } = readData(true);
  const placed = new Set<string>();
  for (const s of schedules) for (const a of s.schedule) placed.add(a.student);
  const ranked = studentPreferences.filter((p) => placed.has(p.identifier));
  const prefs = preparePreferencesForScheduling(ranked, activities).studentPreferences;
  const tables = buildCompareTables(schedules, prefs, ranked, activities, scoringOptions);

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const overview = writeTable(ss, COMPARE_OVERVIEW_SHEET, tables.overview);
  overview.setColumnWidth(1, 280);
  overview.setColumnWidth(2, 70);
  for (let i = 0; i < schedules.length; i++) overview.setColumnWidth(3 + i, 110);
  overview.setFrozenRows(1);
  overview.setFrozenColumns(1);

  const rosters = writeTable(ss, COMPARE_ROSTERS_SHEET, tables.rosters);
  const { values } = tables.rosters;
  rosters.setFrozenRows(1);
  rosters.setFrozenColumns(1);
  rosters.setColumnWidth(1, 180);
  rosters.setColumnWidth(2, 60);
  for (let i = 0; i < schedules.length; i++) {
    const c = tables.rosters.firstBlockCol + i * tables.rosters.blockWidth + 1; // 1-based
    rosters.setColumnWidth(c, 220);
    rosters.setColumnWidth(c + 1, 55);
    rosters.setColumnWidth(c + 2, 300);
    rosters
      .getRange(1, c, values.length, 1)
      .setBorder(null, true, null, null, null, null, "#999999", SpreadsheetApp.BorderStyle.SOLID);
  }
  // A filter on the header row: sort or filter by any schedule's activity.
  rosters.getRange(1, 1, values.length, values[0].length).createFilter();

  ss.setActiveSheet(rosters);
  return {
    sheetName: COMPARE_ROSTERS_SHEET,
    students: tables.students,
    differing: tables.differingCount,
  };
}

/**
 * Add one schedule to the comparison already on the sheets (as the next
 * column), rescoring every schedule against the current preferences. Starts a
 * new comparison if there isn't one.
 */
export function addToComparison(entry: { alg?: string; schedule: Schedule }): {
  sheetName: string;
  count: number;
  added: boolean;
  differing: number;
} {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rosters = ss.getSheetByName(COMPARE_ROSTERS_SHEET);
  const overview = ss.getSheetByName(COMPARE_OVERVIEW_SHEET);
  const madeBy = overview
    ? readOverviewMadeBy(overview.getDataRange().getValues())
    : new Map<string, string>();
  const existing = rosters
    ? readRosterSchedules(rosters.getDataRange().getValues(), madeBy)
    : [];
  if (existing.some((e) => sameSchedule(e.schedule, entry.schedule))) {
    if (rosters) ss.setActiveSheet(rosters);
    return { sheetName: COMPARE_ROSTERS_SHEET, count: existing.length, added: false, differing: 0 };
  }
  const all = [
    ...existing,
    { label: `#${existing.length + 1}`, alg: entry.alg, schedule: entry.schedule },
  ];
  const r = writeComparison(all);
  return { sheetName: r.sheetName, count: all.length, added: true, differing: r.differing };
}

/** Clear (or create) a sheet and write a table with its formatting. */
function writeTable(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
  name: string,
  table: SheetTable
): GoogleAppsScript.Spreadsheet.Sheet {
  let sheet = ss.getSheetByName(name);
  if (sheet) {
    sheet.getFilter()?.remove();
    sheet.clear();
    sheet.clearNotes();
    sheet.setFrozenRows(0);
    sheet.setFrozenColumns(0);
  } else {
    sheet = ss.insertSheet(name);
  }
  const nRows = table.values.length;
  const nCols = table.values[0].length;
  if (sheet.getMaxColumns() < nCols) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), nCols - sheet.getMaxColumns());
  }
  if (sheet.getMaxRows() < nRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), nRows - sheet.getMaxRows());
  }
  const range = sheet.getRange(1, 1, nRows, nCols);
  range.setValues(table.values);
  range.setBackgrounds(table.backgrounds as string[][]);
  const weights = table.values.map((r, i) =>
    r.map((_, j) => (i === 0 || j === 0 ? "bold" : "normal"))
  );
  for (const [r, c] of table.bold) weights[r][c] = "bold";
  range.setFontWeights(weights);
  range.setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  sheet.getRange(1, 1, 1, nCols).setBackground("#e8eaf6");
  if (table.headerNotes) {
    const notes = [table.headerNotes.slice(0, nCols)];
    while (notes[0].length < nCols) notes[0].push("");
    sheet.getRange(1, 1, 1, nCols).setNotes(notes);
  }
  return sheet;
}
