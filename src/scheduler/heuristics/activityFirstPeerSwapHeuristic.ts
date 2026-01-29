import type { Activity, Schedule, StudentPreferences } from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import {
  scoreSchedule,
  scoreScheduleWithBreakdown,
} from "../scoring/scoreSchedule";
import { assignByActivity } from "./activityFirstHeuristic";
import { withRespectMinsAllowZeroFallback } from "./respectMinsWrapper";

const buildActivityWeightMap = (prefs: StudentPreferences[]) => {
  const map = new Map<string, Map<string, number>>();
  for (const pref of prefs) {
    const activityWeights = new Map<string, number>();
    for (const activityPref of pref.activity) {
      activityWeights.set(activityPref.activity, activityPref.weight);
    }
    map.set(pref.identifier, activityWeights);
  }
  return map;
};

const scheduleFromAssignments = (
  assignments: Map<string, string>
): Schedule => {
  const schedule: Schedule = [];
  for (const [student, activity] of assignments.entries()) {
    schedule.push({ student, activity });
  }
  return schedule;
};

const improveByPeerSwaps = (
  schedule: Schedule,
  prefs: StudentPreferences[],
  activities: Activity[],
  scoringOptions = DEFAULT_SCORING_OPTIONS,
  maxSwaps = 35,
  candidateCount = 40,
  partnerCount = 80
): Schedule => {
  if (schedule.length === 0) return schedule;

  const assignments = new Map<string, string>();
  for (const entry of schedule) {
    assignments.set(entry.student, entry.activity);
  }

  const activityWeightMap = buildActivityWeightMap(prefs);
  let currentSchedule = scheduleFromAssignments(assignments);
  let currentScore = scoreSchedule(currentSchedule, prefs, scoringOptions);

  for (let step = 0; step < maxSwaps; step += 1) {
    const breakdown = scoreScheduleWithBreakdown(
      currentSchedule,
      prefs,
      scoringOptions
    );
    const scores = Array.from(breakdown.perStudentScores.entries()).sort(
      (a, b) => {
        if (a[1] !== b[1]) return a[1] - b[1];
        return a[0].localeCompare(b[0]);
      }
    );

    const candidates = scores.slice(0, candidateCount).map(([id]) => id);
    const partners = scores.slice(0, partnerCount).map(([id]) => id);

    let bestScore = currentScore;
    let bestSwap: { a: string; b: string } | null = null;

    for (const a of candidates) {
      const activityA = assignments.get(a);
      if (!activityA) continue;
      const weightA = activityWeightMap.get(a)?.get(activityA) ?? 0;
      for (const b of partners) {
        if (a === b) continue;
        const activityB = assignments.get(b);
        if (!activityB || activityB === activityA) continue;
        const weightAInB = activityWeightMap.get(a)?.get(activityB) ?? 0;
        if (weightAInB <= weightA) continue;

        assignments.set(a, activityB);
        assignments.set(b, activityA);
        const candidateSchedule = scheduleFromAssignments(assignments);
        const candidateScore = scoreSchedule(
          candidateSchedule,
          prefs,
          scoringOptions
        );
        if (candidateScore > bestScore) {
          bestScore = candidateScore;
          bestSwap = { a, b };
        }
        assignments.set(a, activityA);
        assignments.set(b, activityB);
      }
    }

    if (!bestSwap) {
      break;
    }

    const activityA = assignments.get(bestSwap.a)!;
    const activityB = assignments.get(bestSwap.b)!;
    assignments.set(bestSwap.a, activityB);
    assignments.set(bestSwap.b, activityA);
    currentSchedule = scheduleFromAssignments(assignments);
    currentScore = bestScore;
  }

  return currentSchedule;
};

const assignByActivitySeed = withRespectMinsAllowZeroFallback(assignByActivity);

export const assignByActivityWithPeerSwaps = (
  prefs: StudentPreferences[],
  activities: Activity[],
  scoringOptions = DEFAULT_SCORING_OPTIONS
): Schedule => {
  const base = assignByActivitySeed(prefs, activities);
  return improveByPeerSwaps(base, prefs, activities, scoringOptions);
};
