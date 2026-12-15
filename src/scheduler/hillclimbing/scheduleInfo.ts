import { scheduleToId } from "./scheduleSaver";

import type {
  Schedule,
  Activity,
  StudentPreferences,
  ScheduleInfo,
  ScoringOptions,
} from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import { scoreSchedule, validateSchedule } from "../scoring/scoreSchedule";

/** Move hand-placed students (StudentPreferences.fixed) to their placement.
 * Every schedule passes through here, so no heuristic needs to know about
 * hand placements; the scorer's penalty keeps improvers from undoing them. */
export const pinFixedStudents = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
): Schedule => {
  const fixed = new Map<string, string>();
  for (const p of studentPreferences) if (p.fixed) fixed.set(p.identifier, p.fixed);
  if (!fixed.size) return schedule;
  let changed = false;
  const out = schedule.map((a) => {
    const f = fixed.get(a.student);
    if (f === undefined || f === a.activity) return a;
    changed = true;
    return { student: a.student, activity: f };
  });
  return changed ? out : schedule;
};

export const createScheduleInfo = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  alg: string,
  generation = 0,
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS
): ScheduleInfo => {
  // Infer if we're in peer-only mode: all students have no meaningful activity preferences
  // (either empty or all weights are 0)
  const isPeerOnlyMode = studentPreferences.every(
    (pref) =>
      pref.activity.length === 0 || pref.activity.every((a) => a.weight === 0)
  );

  schedule = pinFixedStudents(schedule, studentPreferences);
  return {
    schedule,
    score: scoreSchedule(schedule, studentPreferences, scoringOptions, activities),
    invalid: validateSchedule(schedule, activities),
    alg,
    id: scheduleToId(schedule, activities, isPeerOnlyMode),
    generation,
  };
};
