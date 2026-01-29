import type {
  StudentPreferences,
  Activity,
  Assignment,
  Schedule,
} from "../../types";
import { getCohorts } from "./assignByCohorts";

type Candidate = {
  id: string;
  weight: number;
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

const cohortStrength = (
  cohort: string[],
  prefMap: Map<string, StudentPreferences>
) => {
  const cohortSet = new Set(cohort);
  let strength = 0;
  for (const studentId of cohort) {
    const pref = prefMap.get(studentId);
    if (!pref) continue;
    for (const peerPref of pref.peer) {
      if (peerPref.weight > 0 && cohortSet.has(peerPref.peer)) {
        strength += peerPref.weight;
      }
    }
  }
  return strength;
};

export const assignByDemand = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  const prefMap = new Map(prefs.map((pref) => [pref.identifier, pref]));
  const weightMap = buildWeightMap(prefs);

  const topChoiceCounts = new Map<string, number>();
  const totalWeights = new Map<string, number>();
  for (const activity of activities) {
    topChoiceCounts.set(activity.activity, 0);
    totalWeights.set(activity.activity, 0);
  }

  for (const student of prefs) {
    if (!student.activity.length) {
      continue;
    }
    let maxWeight = -Infinity;
    for (const pref of student.activity) {
      maxWeight = Math.max(maxWeight, pref.weight);
      totalWeights.set(
        pref.activity,
        (totalWeights.get(pref.activity) || 0) + pref.weight
      );
    }
    if (!Number.isFinite(maxWeight)) {
      continue;
    }
    for (const pref of student.activity) {
      if (pref.weight === maxWeight) {
        topChoiceCounts.set(
          pref.activity,
          (topChoiceCounts.get(pref.activity) || 0) + 1
        );
      }
    }
  }

  const activityOrder = activities
    .map((activity) => ({
      activity: activity.activity,
      demand: topChoiceCounts.get(activity.activity) || 0,
      weightTotal: totalWeights.get(activity.activity) || 0,
      capacity: activity.capacity,
    }))
    .sort((a, b) => {
      if (b.demand !== a.demand) return b.demand - a.demand;
      if (b.weightTotal !== a.weightTotal) return b.weightTotal - a.weightTotal;
      return a.activity.localeCompare(b.activity);
    });

  const assignments: Assignment[] = [];
  const assigned = new Set<string>();
  const activityCounts = new Map<string, number>();
  for (const activity of activities) {
    activityCounts.set(activity.activity, 0);
  }

  const minPeerWeight = 3;

  for (const activityInfo of activityOrder) {
    const activity = activityInfo.activity;
    const capacity = activityInfo.capacity;
    const used = activityCounts.get(activity) || 0;
    let remaining = capacity - used;
    if (remaining <= 0) continue;

    const candidates: Candidate[] = [];
    for (const student of prefs) {
      if (assigned.has(student.identifier)) continue;
      const weight = weightMap.get(student.identifier)?.get(activity);
      if (weight === undefined) continue;
      candidates.push({ id: student.identifier, weight });
    }

    if (candidates.length === 0) {
      continue;
    }

    candidates.sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      return a.id.localeCompare(b.id);
    });

    if (candidates.length <= remaining) {
      for (const candidate of candidates) {
        assignments.push({ student: candidate.id, activity });
        assigned.add(candidate.id);
      }
      activityCounts.set(activity, used + candidates.length);
      continue;
    }

    const candidatePrefs = candidates
      .map((c) => prefMap.get(c.id))
      .filter(Boolean) as StudentPreferences[];
    let cohorts = getCohorts(candidatePrefs, remaining, minPeerWeight).filter(
      (cohort) => cohort.length > 1
    );
    cohorts.sort((a, b) => {
      const strengthA = cohortStrength(a, prefMap);
      const strengthB = cohortStrength(b, prefMap);
      if (strengthB !== strengthA) return strengthB - strengthA;
      if (b.length !== a.length) return b.length - a.length;
      return a.join(",").localeCompare(b.join(","));
    });

    for (const cohort of cohorts) {
      if (remaining <= 0) break;
      if (cohort.length > remaining) continue;
      if (cohort.some((id) => assigned.has(id))) continue;
      for (const id of cohort) {
        assignments.push({ student: id, activity });
        assigned.add(id);
      }
      remaining -= cohort.length;
    }

    if (remaining > 0) {
      for (const candidate of candidates) {
        if (remaining <= 0) break;
        if (assigned.has(candidate.id)) continue;
        assignments.push({ student: candidate.id, activity });
        assigned.add(candidate.id);
        remaining -= 1;
      }
    }

    activityCounts.set(activity, capacity - remaining);
  }

  const unassigned = prefs.filter((pref) => !assigned.has(pref.identifier));
  for (const student of unassigned) {
    const sortedPrefs = [...student.activity].sort(
      (a, b) => b.weight - a.weight
    );
    let placed = false;
    for (const pref of sortedPrefs) {
      const used = activityCounts.get(pref.activity);
      if (used === undefined) continue;
      const cap = activities.find((a) => a.activity === pref.activity)?.capacity;
      if (cap === undefined) continue;
      if (used < cap) {
        assignments.push({ student: student.identifier, activity: pref.activity });
        activityCounts.set(pref.activity, used + 1);
        assigned.add(student.identifier);
        placed = true;
        break;
      }
    }

    if (!placed) {
      for (const activity of activities) {
        const used = activityCounts.get(activity.activity) || 0;
        if (used < activity.capacity) {
          assignments.push({ student: student.identifier, activity: activity.activity });
          activityCounts.set(activity.activity, used + 1);
          assigned.add(student.identifier);
          placed = true;
          break;
        }
      }
    }

    if (!placed) {
      throw new Error(`No available activities for student: ${student.identifier}`);
    }
  }

  return assignments;
};
