import type { Schedule } from "../types";
import { readData } from "./readData";
import { preparePreferencesForScheduling } from "../scheduler/utils/normalizePreferences";
import { buildCompareTable } from "../scheduler/scoring/compareTable";

export const COMPARE_SHEET_NAME = "Compare Schedules";

/**
 * Write several schedules side by side to the "Compare Schedules" sheet
 * (replacing the previous comparison there) and switch to it. Scores and
 * explanations use the preferences currently on the sheets.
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
  const table = buildCompareTable(schedules, prefs, ranked, activities, scoringOptions);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(COMPARE_SHEET_NAME);
  if (sheet) {
    sheet.clear();
    sheet.setFrozenRows(0);
    sheet.setFrozenColumns(0);
  } else {
    sheet = ss.insertSheet(COMPARE_SHEET_NAME);
  }
  const nRows = table.values.length;
  const nCols = table.values[0].length;
  if (sheet.getMaxColumns() < nCols) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), nCols - sheet.getMaxColumns());
  }
  if (sheet.getMaxRows() < nRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), nRows - sheet.getMaxRows());
  }
  sheet.getRange(1, 1, nRows, nCols).setValues(table.values);

  // Formatting: one batched call per property.
  const bg: string[][] = table.values.map((r) => r.map(() => null as unknown as string));
  for (const [r, c] of table.changed) bg[r][c] = "#fff2cc"; // differs from the first schedule
  sheet.getRange(1, 1, nRows, nCols).setBackgrounds(bg);
  sheet.getRange(1, 1, 1, nCols).setFontWeight("bold");
  sheet.getRange(table.studentHeaderRow + 1, 1, 1, nCols).setFontWeight("bold").setBackground("#e8eaf6");
  sheet.getRange(1, 1, nRows, 1).setFontWeight("bold");
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(1);
  sheet.setColumnWidth(1, 180);
  sheet.setColumnWidth(2, 60);
  for (let i = 0; i < schedules.length; i++) {
    const c = table.firstBlockCol + i * table.blockWidth + 1; // 1-based
    sheet.setColumnWidth(c, 200);
    sheet.setColumnWidth(c + 1, 55);
    sheet.setColumnWidth(c + 2, 320);
    // Separate the blocks visually.
    sheet
      .getRange(1, c, nRows, 1)
      .setBorder(null, true, null, null, null, null, "#999999", SpreadsheetApp.BorderStyle.SOLID);
  }
  sheet.getRange(1, 1, nRows, nCols).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP);
  ss.setActiveSheet(sheet);
  return {
    sheetName: COMPARE_SHEET_NAME,
    students: nRows - table.studentHeaderRow - 1,
    differing: table.differingCount,
  };
}
