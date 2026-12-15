import type {
  Schedule,
  Activity,
  StudentPreferences,
  ScoringOptions,
} from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import { scoreSchedule, scoreScheduleWithBreakdown, validateSchedule } from "../scoring/scoreSchedule";
import { getCohorts } from "../heuristics/assignByCohorts";
import { improveWithChains } from "./chainImprover";

const getScheduleData = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[]
): {
  rosters: Map<string, StudentPreferences[]>;
  assignments: Map<string, StudentPreferences>;
} => {
  let rosters = new Map<string, StudentPreferences[]>();
  let assignments = new Map<string, StudentPreferences>();
  for (let s of schedule) {
    let sp = studentPreferences.find((p) => p.identifier === s.student)!;
    if (!rosters.has(s.activity)) {
      rosters.set(s.activity, []);
    }
    rosters.get(s.activity)!.push(sp);
    assignments.set(s.student, sp);
  }
  return {
    rosters,
    assignments,
  };
};

/** A valid schedule must stay valid. An invalid one (for example, a construction
 * heuristic that left a group under its minimum) may take any score gain: insisting
 * on validity from an invalid start rejects every candidate, so the search scores
 * all of them (tens of thousands for a camp-sized roster) and changes nothing. */
const acceptsValidity = (
  startValid: boolean,
  candidate: Schedule,
  activities: Activity[]
): boolean => !startValid || !validateSchedule(candidate, activities);

export const improveLeastHappyWithSwaps = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoringOptions: ScoringOptions
): { schedule: Schedule; improved: boolean } => {
  const { totalScore: currentScore, perStudentScores } = scoreScheduleWithBreakdown(
    schedule,
    studentPreferences,
    scoringOptions,
    activities
  );
  const startValid = !validateSchedule(schedule, activities);
  let data = getScheduleData(schedule, studentPreferences);

  // Sort students by happiness (ascending)
  let studentHappiness: {
    student: StudentPreferences;
    happiness: number;
  }[] = [];
  data.rosters.forEach((roster) => {
    for (let student of roster) {
      studentHappiness.push({
        student: student,
        happiness: perStudentScores.get(student.identifier) ?? 0,
      });
    }
  });
  studentHappiness.sort((a, b) => a.happiness - b.happiness);

  // Iterate through the least-happy students
  for (let { student: unhappyStudent } of studentHappiness) {
    const currentAssignment = schedule.find(
      (s) => s.student === unhappyStudent.identifier
    );
    const currentActivity = currentAssignment?.activity;

    // Try direct moves first
    for (const pref of [...unhappyStudent.activity].sort(
      (a, b) => b.weight - a.weight
    )) {
      if (pref.activity === currentActivity) continue; // Skip current activity

      const roster = data.rosters.get(pref.activity) || [];
      const capacity = activities.find(
        (a) => a.activity === pref.activity
      )?.capacity;
      if (capacity === undefined) {
        continue;
      }
      if (roster.length < capacity) {
        // Apply direct move
        const newSchedule = schedule.map((assignment) =>
          assignment.student === unhappyStudent.identifier
            ? { ...assignment, activity: pref.activity }
            : assignment
        );

        const newScore = scoreSchedule(
          newSchedule,
          studentPreferences,
          scoringOptions,
          activities
        );
        if (newScore > currentScore && acceptsValidity(startValid, newSchedule, activities)) {
          return { schedule: newSchedule, improved: true };
        }
      }
    }

    // Try swaps if moves aren't possible
    for (const pref of [...unhappyStudent.activity].sort(
      (a, b) => b.weight - a.weight
    )) {
      const roster = data.rosters.get(pref.activity) || [];
      const capacity = activities.find(
        (a) => a.activity === pref.activity
      )?.capacity;
      if (capacity === undefined || pref.activity === currentActivity) {
        continue;
      }

      for (const otherStudentId of roster.map((s) => s.identifier)) {
        const otherStudent = studentPreferences.find(
          (p) => p.identifier === otherStudentId
        );
        if (!otherStudent) continue;

        // Simulate the swap
        const newSchedule = schedule.map((assignment) => {
          if (assignment.student === unhappyStudent.identifier) {
            return { ...assignment, activity: pref.activity };
          }
          if (assignment.student === otherStudent.identifier) {
            return { ...assignment, activity: currentActivity || "Unassigned" };
          }
          return assignment;
        });

        const newScore = scoreSchedule(
          newSchedule,
          studentPreferences,
          scoringOptions,
          activities
        );
        if (newScore > currentScore && acceptsValidity(startValid, newSchedule, activities)) {
          return { schedule: newSchedule, improved: true };
        }
      }
    }
  }

  // No improvements found
  return { schedule, improved: false };
};

export const mutateSchedule = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  let nmutations = Math.ceil(
    Math.max(1, schedule.length * (0.05 + Math.random() * 0.1))
  );
  let output = schedule.slice();
  for (let i = 0; i < nmutations; i++) {
    let toMutate = Math.floor(Math.random() * output.length);
    let currentAssignment = output[toMutate];
    let student = studentPreferences.find(
      (s) => s.identifier === currentAssignment.student
    );
    if (!student) {
      continue;
    }
    let currentActivity = currentAssignment.activity;
    let options = student.activity.filter(
      (a) => a.activity !== currentActivity
    );
    if (options.length === 0) {
      continue;
    }
    let newActivity =
      options[Math.floor(Math.random() * options.length)].activity;
    let targetActivity = activities.find((a) => a.activity === newActivity);
    if (!targetActivity) {
      continue;
    }
    let roster = output.filter((a) => a.activity === newActivity);
    let capacity = targetActivity.capacity;
    if (roster.length < capacity) {
      // Just add us then
      output[toMutate] = { ...currentAssignment, activity: newActivity };
    } else {
      // Otherwise swap us
      let swapWith = roster[Math.floor(Math.random() * roster.length)];
      output[toMutate] = { ...currentAssignment, activity: newActivity };
      output[output.indexOf(swapWith)] = {
        ...swapWith,
        activity: currentActivity,
      };
    }
  }
  return output;
};

export const improveByMovingCohorts = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoringOptions: ScoringOptions
): { schedule: Schedule; improved: boolean } => {
  const topChoices = new Map(studentPreferences.map((student) => [
    student.identifier,
    [...student.activity].sort((a, b) => b.weight - a.weight)[0]?.activity,
  ]));
  const startValid = !validateSchedule(schedule, activities);
  const currentScore = scoreSchedule(schedule, studentPreferences, scoringOptions, activities);
  // Step 1: Identify students who are not in their top choice but could move as a cohort
  const studentsNeedingMoves = studentPreferences.filter((student) => {
    const currentAssignment = schedule.find(
      (s) => s.student === student.identifier
    );
    const topChoice = topChoices.get(student.identifier);
    const currentActivity = currentAssignment?.activity;
    const topChoiceInfo = activities.find((a) => a.activity === topChoice);
    if (!topChoiceInfo) {
      return false;
    }
    const availableSpots =
      topChoiceInfo.capacity -
      schedule.filter((s) => s.activity === topChoice).length;

    return currentActivity !== topChoice && availableSpots >= 2; // At least room for a small cohort
  });

  if (studentsNeedingMoves.length === 0) return { schedule, improved: false };

  // Step 2: Group students by their top-choice activity
  const groupedByTopChoice: Map<string, string[]> = new Map();

  for (const student of studentsNeedingMoves) {
    const topChoice = topChoices.get(student.identifier)!;
    if (!groupedByTopChoice.has(topChoice)) {
      groupedByTopChoice.set(topChoice, []);
    }
    groupedByTopChoice.get(topChoice)!.push(student.identifier);
  }

  // Step 3: Try moving cohorts based on available spots
  let improved = false;

  for (const [activity, students] of groupedByTopChoice.entries()) {
    const activityInfo = activities.find((a) => a.activity === activity);
    if (!activityInfo) {
      continue;
    }
    const availableSpots =
      activityInfo.capacity -
      schedule.filter((s) => s.activity === activity).length;

    // Get cohorts within this group based on peer preferences
    const moveableCohorts = getCohorts(
      studentsNeedingMoves.filter((s) => students.includes(s.identifier)), // Only students in this group
      availableSpots, // Cohort can't exceed available spots
      3 // Min peer weight threshold
    ).filter((cohort) => cohort.length > 1);

    for (const cohort of moveableCohorts) {
      // Try moving the whole cohort
      let newSchedule = schedule.map((assignment) =>
        cohort.includes(assignment.student)
          ? { ...assignment, activity: activity }
          : assignment
      );

      let newScore = scoreSchedule(
        newSchedule,
        studentPreferences,
        scoringOptions,
        activities
      );
      if (
        acceptsValidity(startValid, newSchedule, activities) && newScore >
        currentScore
      ) {
        return { schedule: newSchedule, improved: true };
      }
    }
  }

  return { schedule, improved };
};

/** Change a group's topic without passing through undersized intermediate groups.
 * Also exchange whole rosters so full activities can trade topics without vacancy.
 */
export const improveByMovingWholeGroups = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  scoringOptions: ScoringOptions
): { schedule: Schedule; improved: boolean } => {
  let bestSchedule = schedule;
  let bestScore = scoreSchedule(schedule, studentPreferences, scoringOptions, activities);
  const occupied = new Set(schedule.map((assignment) => assignment.activity));
  for (const source of occupied) {
    for (const target of activities) {
      if (target.activity === source) continue;
      // An occupied target exchanges rosters. An empty one receives the source roster.
      const exchange = occupied.has(target.activity);
      const candidate = schedule.map((assignment) => {
        if (assignment.activity === source) return { ...assignment, activity: target.activity };
        if (exchange && assignment.activity === target.activity) return { ...assignment, activity: source };
        return assignment;
      });
      if (validateSchedule(candidate, activities)) continue;
      const score = scoreSchedule(candidate, studentPreferences, scoringOptions, activities);
      if (score > bestScore) {
        bestScore = score;
        bestSchedule = candidate;
      }
    }
  }
  return { schedule: bestSchedule, improved: bestSchedule !== schedule };
};

export const improveScheduleLegacy = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  maxIterations = 10,
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS
): Schedule => {
  let { schedule: newSchedule, improved } = improveLeastHappyWithSwaps(
    schedule,
    studentPreferences,
    activities,
    scoringOptions
  );

  let iterations = 1;
  schedule = newSchedule;
  let strategy: "cohort" | "leasthappy" = "cohort";

  while (improved && iterations < maxIterations) {
    if (strategy === "cohort") {
      ({ schedule: newSchedule, improved } = improveByMovingCohorts(
        schedule,
        studentPreferences,
        activities,
        scoringOptions
      ));

      if (!improved) {
        strategy = "leasthappy"; // Switch to least-happy swaps if cohort moves fail
      }
    } else if (strategy === "leasthappy") {
      ({ schedule: newSchedule, improved } = improveLeastHappyWithSwaps(
        schedule,
        studentPreferences,
        activities,
        scoringOptions
      ));
    }

    if (!improved) {
      newSchedule = mutateSchedule(schedule, studentPreferences, activities);
      ({ schedule: newSchedule, improved } = improveLeastHappyWithSwaps(
        newSchedule,
        studentPreferences,
        activities,
        scoringOptions
      ));

      // Reset strategy to cohort-based moves first
      strategy = "cohort";
    }

    schedule = newSchedule;
    iterations++;
  }

  return schedule;
};

type ImprovementStrategy = {
  name: string;
  fn: (schedule: Schedule) => Schedule;
};

export const improveSchedule = (
  schedule: Schedule,
  studentPreferences: StudentPreferences[],
  activities: Activity[],
  maxIterations = 10,
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS
): Schedule => {
  let current = schedule;
  let currentScore = scoreSchedule(
    current,
    studentPreferences,
    scoringOptions,
    activities
  );

  const strategies: ImprovementStrategy[] = [
    {
      // Multi-student move chains (see chainImprover.ts). Cheap thanks to
      // incremental scoring, and finds what pairwise swaps can't.
      name: "Chains",
      fn: (s) =>
        improveWithChains(s, studentPreferences, activities, scoringOptions)
          .schedule,
    },
    {
      name: "Least Happy",
      fn: (s) =>
        improveLeastHappyWithSwaps(
          s,
          studentPreferences,
          activities,
          scoringOptions
        ).schedule,
    },
    {
      name: "Cohort",
      fn: (s) =>
        improveByMovingCohorts(
          s,
          studentPreferences,
          activities,
          scoringOptions
        ).schedule,
    },
    {
      name: "Whole Group",
      fn: (s) => improveByMovingWholeGroups(
        s, studentPreferences, activities, scoringOptions
      ).schedule,
    },
    {
      name: "Mutate + Least Happy",
      fn: (s) =>
        improveLeastHappyWithSwaps(
          mutateSchedule(s, studentPreferences, activities),
          studentPreferences,
          activities,
          scoringOptions
        ).schedule,
    },
    {
      name: "Mutate + Cohort",
      fn: (s) =>
        improveByMovingCohorts(
          mutateSchedule(s, studentPreferences, activities),
          studentPreferences,
          activities,
          scoringOptions
        ).schedule,
    },
  ];

  let currentValid = !validateSchedule(current, activities);
  let iterations = 0;
  while (iterations < maxIterations) {
    let bestSchedule = current;
    let bestScore = currentScore;
    let bestValid = currentValid;

    for (const strategy of strategies) {
      const candidate = strategy.fn(current);
      const candidateValid = !validateSchedule(candidate, activities);
      // Never give up validity; from an invalid start, reaching validity wins outright.
      if (bestValid && !candidateValid) {
        continue;
      }
      const candidateScore = scoreSchedule(
        candidate,
        studentPreferences,
        scoringOptions,
        activities
      );
      if ((candidateValid && !bestValid) || candidateScore > bestScore) {
        bestScore = candidateScore;
        bestSchedule = candidate;
        bestValid = candidateValid;
      }
    }

    if (bestSchedule === current) {
      break;
    }

    current = bestSchedule;
    currentScore = bestScore;
    currentValid = bestValid;
    iterations += 1;
  }

  return current;
};
