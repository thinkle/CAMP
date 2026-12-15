import { scheduleToId } from "./scheduleSaver";

import type {
  Schedule,
  Activity,
  StudentPreferences,
  ScheduleInfo,
  ScoringOptions,
} from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import { realScore, scoreSchedule, validateSchedule } from "../scoring/scoreSchedule";

/** Move hand-placed students (StudentPreferences.fixed) to their placement.
 * Every new search result passes through here (createScheduleInfo), so no
 * heuristic needs to know about hand placements; the scorer's penalty keeps
 * improvers from undoing them. Never use it on a schedule someone already has
 * (see scoreExistingSchedule). */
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

const peerOnly = (studentPreferences: StudentPreferences[]) =>
  // Peer-only mode: no student has a meaningful activity preference.
  studentPreferences.every(
    (pref) => pref.activity.length === 0 || pref.activity.every((a) => a.weight === 0),
  );

/** Rescore a schedule someone already has (in the list, on a sheet) against
 * the current preferences, exactly as it is: hand placements added since it
 * was made are not applied, and its score has no search penalty for them. */
export const scoreExistingSchedule = (
  info: ScheduleInfo,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS,
): ScheduleInfo => ({
  ...info,
  score: realScore(info.schedule, studentPreferences, scoringOptions, activities).totalScore,
  invalid: validateSchedule(info.schedule, activities),
  id: scheduleToId(info.schedule, activities, peerOnly(studentPreferences)),
});

/** Wrap a NEW search result: hand-placed students are moved into place. */
export const createScheduleInfo = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  alg: string,
  generation = 0,
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS
): ScheduleInfo => {
  const isPeerOnlyMode = peerOnly(studentPreferences);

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
