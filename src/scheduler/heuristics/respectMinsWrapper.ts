import type { Activity, Schedule, StudentPreferences } from "../../types";
import { preparePreferencesForScheduling } from "../utils/normalizePreferences";

export type AssignmentHeuristic = (
  prefs: StudentPreferences[],
  activities: Activity[]
) => Schedule;

type SeedResult = {
  seededAssignments: Schedule;
  remainingPrefs: StudentPreferences[];
  remainingActivities: Activity[];
};

type SeedOptions = {
  allowZeroFallback?: boolean;
};

const buildWeightMap = (prefs: StudentPreferences[]) => {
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

const seedMinSizes = (
  prefs: StudentPreferences[],
  activities: Activity[],
  options: SeedOptions = {}
): SeedResult => {
  const { studentPreferences } = preparePreferencesForScheduling(
    prefs,
    activities
  );
  const totalStudents = studentPreferences.length;

  const demandCounts = new Map<string, number>();
  for (const activity of activities) {
    demandCounts.set(activity.activity, 0);
  }

  for (const student of studentPreferences) {
    for (const pref of student.activity) {
      if (pref.weight > 0) {
        demandCounts.set(
          pref.activity,
          (demandCounts.get(pref.activity) || 0) + 1
        );
      }
    }
  }

  let totalCapacity = activities.reduce((sum, a) => sum + a.capacity, 0);
  const openSet = new Set(activities.map((a) => a.activity));

  const closeIfPossible = (activity: Activity) => {
    if (totalCapacity - activity.capacity >= totalStudents) {
      openSet.delete(activity.activity);
      totalCapacity -= activity.capacity;
      return true;
    }
    return false;
  };

  const minSizeActivities = activities
    .slice()
    .filter((a) => (a.minSize ?? 0) > 0)
    .sort((a, b) => {
      const demandA = demandCounts.get(a.activity) || 0;
      const demandB = demandCounts.get(b.activity) || 0;
      if (demandA !== demandB) return demandA - demandB;
      return a.activity.localeCompare(b.activity);
    });

  for (const activity of minSizeActivities) {
    const minSize = activity.minSize ?? 0;
    const demand = demandCounts.get(activity.activity) || 0;
    if (demand < minSize) {
      if (!closeIfPossible(activity)) {
        throw new Error(
          `Cannot respect min size for ${activity.activity} with available capacity.`
        );
      }
    }
  }

  const openActivities = activities.filter((activity) =>
    openSet.has(activity.activity)
  );
  const fallbackActivities = openActivities.map((activity) => ({
    activity: activity.activity,
    weight: 0,
  }));

  const filteredPrefs = studentPreferences.map((student) => {
    const filtered = student.activity.filter((pref) =>
      openSet.has(pref.activity)
    );
    return {
      identifier: student.identifier,
      activity:
        filtered.length > 0
          ? filtered.map((pref) => ({ ...pref }))
          : fallbackActivities.map((pref) => ({ ...pref })),
      peer: student.peer.map((pref) => ({ ...pref })),
    };
  });

  const weightMap = buildWeightMap(filteredPrefs);
  const activityCounts = new Map<string, number>();
  for (const activity of openActivities) {
    activityCounts.set(activity.activity, 0);
  }

  const seedAssignments: Schedule = [];
  const assigned = new Set<string>();

  const seedOrder = openActivities
    .slice()
    .filter((a) => (a.minSize ?? 0) > 0)
    .sort((a, b) => {
      const minA = a.minSize ?? 0;
      const minB = b.minSize ?? 0;
      if (minB !== minA) return minB - minA;
      const demandA = demandCounts.get(a.activity) || 0;
      const demandB = demandCounts.get(b.activity) || 0;
      if (demandB !== demandA) return demandB - demandA;
      return a.activity.localeCompare(b.activity);
    });

  for (const activity of seedOrder) {
    const minSize = activity.minSize ?? 0;
    const candidates = filteredPrefs
      .filter((student) => !assigned.has(student.identifier))
      .map((student) => ({
        id: student.identifier,
        weight: weightMap.get(student.identifier)?.get(activity.activity) ?? 0,
      }))
      .filter((candidate) => candidate.weight > 0)
      .sort((a, b) => {
        if (b.weight !== a.weight) return b.weight - a.weight;
        return a.id.localeCompare(b.id);
      });

    if (candidates.length < minSize) {
      if (closeIfPossible(activity)) {
        openSet.delete(activity.activity);
        activityCounts.delete(activity.activity);
        continue;
      }
      throw new Error(
        `Cannot seed min size for ${activity.activity}; insufficient demand.`
      );
    }

    const toAssign = candidates.slice(0, minSize);
    for (const candidate of toAssign) {
      seedAssignments.push({
        student: candidate.id,
        activity: activity.activity,
      });
      assigned.add(candidate.id);
    }
    activityCounts.set(activity.activity, minSize);
  }

  const finalOpenActivities = activities.filter((activity) =>
    openSet.has(activity.activity)
  );

  const finalOpenSet = new Set(
    finalOpenActivities.map((activity) => activity.activity)
  );
  const remainingPrefs = filteredPrefs
    .filter((student) => !assigned.has(student.identifier))
    .map((student) => {
      const positive = student.activity.filter(
        (pref) => pref.weight > 0 && finalOpenSet.has(pref.activity)
      );
      if (options.allowZeroFallback) {
        const positiveActivities = new Set(
          positive.map((pref) => pref.activity)
        );
        const zeroFallback = finalOpenActivities
          .filter((activity) => !positiveActivities.has(activity.activity))
          .map((activity) => ({
            activity: activity.activity,
            weight: 0,
          }));
        const combined =
          positive.length > 0 ? [...positive, ...zeroFallback] : zeroFallback;
        return {
          ...student,
          activity:
            combined.length > 0
              ? combined.map((pref) => ({ ...pref }))
              : finalOpenActivities.map((activity) => ({
                  activity: activity.activity,
                  weight: 0,
                })),
        };
      }

      return {
        ...student,
        activity:
          positive.length > 0
            ? positive.map((pref) => ({ ...pref }))
            : finalOpenActivities.map((activity) => ({
                activity: activity.activity,
                weight: 0,
              })),
      };
    });

  const remainingActivities = finalOpenActivities
    .map((activity) => {
      const used = activityCounts.get(activity.activity) || 0;
      return {
        ...activity,
        capacity: Math.max(0, activity.capacity - used),
      };
    })
    .filter((activity) => activity.capacity > 0);

  return {
    seededAssignments: seedAssignments,
    remainingPrefs,
    remainingActivities,
  };
};

export const withRespectMins = (
  assignFn: AssignmentHeuristic
): AssignmentHeuristic => {
  return (prefs, activities) => {
    const { seededAssignments, remainingPrefs, remainingActivities } =
      seedMinSizes(prefs, activities);

    if (remainingPrefs.length === 0) {
      return seededAssignments;
    }

    const remainingAssignments = assignFn(
      remainingPrefs,
      remainingActivities
    );

    return [...seededAssignments, ...remainingAssignments];
  };
};

export const withRespectMinsAllowZeroFallback = (
  assignFn: AssignmentHeuristic
): AssignmentHeuristic => {
  return (prefs, activities) => {
    const { seededAssignments, remainingPrefs, remainingActivities } =
      seedMinSizes(prefs, activities, { allowZeroFallback: true });

    if (remainingPrefs.length === 0) {
      return seededAssignments;
    }

    const remainingAssignments = assignFn(remainingPrefs, remainingActivities);

    return [...seededAssignments, ...remainingAssignments];
  };
};
