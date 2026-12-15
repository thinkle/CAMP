import { GoogleAppsScript } from "../gasApi";
import type { ScheduleInfo } from "../../types";

/** Add a schedule to the comparison sheets; returns a short status line. */
export const addToCompare = async (info: ScheduleInfo): Promise<string> => {
  try {
    const r = await GoogleAppsScript.addToComparison({ alg: info.alg, schedule: info.schedule });
    return r.added ? `Added as #${r.count} of ${r.count}.` : "Already in the comparison.";
  } catch (e) {
    return `Add failed: ${e instanceof Error ? e.message : String(e)}`;
  }
};
