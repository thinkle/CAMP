import type { Activity, Schedule, StudentPreferences } from "../../types";
import { assignByMostConstrained } from "./mostConstrainedHeuristic";
import { preparePreferencesForScheduling } from "../utils/normalizePreferences";
import { withRespectMins } from "./respectMinsWrapper";

type WeightMap = Map<string, Map<string, number>>;

const buildActivityWeightMap = (
  prefs: StudentPreferences[]
): WeightMap => {
  const map: WeightMap = new Map();
  for (const pref of prefs) {
    const activityWeights = new Map<string, number>();
    for (const activityPref of pref.activity) {
      activityWeights.set(activityPref.activity, activityPref.weight);
    }
    map.set(pref.identifier, activityWeights);
  }
  return map;
};

const buildPeerWeightMap = (prefs: StudentPreferences[]): WeightMap => {
  const map: WeightMap = new Map();
  for (const pref of prefs) {
    const peerWeights = new Map<string, number>();
    for (const peerPref of pref.peer) {
      peerWeights.set(peerPref.peer, peerPref.weight);
    }
    map.set(pref.identifier, peerWeights);
  }
  return map;
};

const getMutualWeight = (
  peerWeights: WeightMap,
  a: string,
  b: string
): number => {
  const weightAB = peerWeights.get(a)?.get(b) ?? 0;
  const weightBA = peerWeights.get(b)?.get(a) ?? 0;
  if (weightAB > 0 && weightBA > 0) {
    return weightAB + weightBA;
  }
  return 0;
};

const buildDemandCounts = (
  prefs: StudentPreferences[],
  activities: Activity[]
) => {
  const demandCounts = new Map<string, number>();
  for (const activity of activities) {
    demandCounts.set(activity.activity, 0);
  }
  for (const student of prefs) {
    for (const pref of student.activity) {
      if (pref.weight > 0) {
        demandCounts.set(
          pref.activity,
          (demandCounts.get(pref.activity) || 0) + 1
        );
      }
    }
  }
  return demandCounts;
};

const sortByCompetition = (
  activities: Activity[],
  demandCounts: Map<string, number>
) => {
  return activities.slice().sort((a, b) => {
    const demandA = demandCounts.get(a.activity) || 0;
    const demandB = demandCounts.get(b.activity) || 0;
    const ratioA = demandA / Math.max(1, a.capacity);
    const ratioB = demandB / Math.max(1, b.capacity);
    if (ratioB !== ratioA) return ratioB - ratioA;
    if (demandB !== demandA) return demandB - demandA;
    return a.activity.localeCompare(b.activity);
  });
};

const assignByCompetitiveDemandCore = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  const { studentPreferences } = preparePreferencesForScheduling(
    prefs,
    activities
  );
  if (studentPreferences.length === 0 || activities.length === 0) {
    return [];
  }

  const activityWeightMap = buildActivityWeightMap(studentPreferences);
  const peerWeightMap = buildPeerWeightMap(studentPreferences);
  const demandCounts = buildDemandCounts(studentPreferences, activities);
  const activityOrder = sortByCompetition(activities, demandCounts);

  const assigned = new Set<string>();
  const assignments: Schedule = [];
  const roster = new Map<string, Set<string>>();
  const remainingCapacity = new Map<string, number>();
  for (const activity of activities) {
    roster.set(activity.activity, new Set());
    remainingCapacity.set(activity.activity, activity.capacity);
  }

  for (const activity of activityOrder) {
    const activityName = activity.activity;
    let capacityLeft = remainingCapacity.get(activityName) || 0;
    if (capacityLeft <= 0) {
      continue;
    }

    const candidates = studentPreferences
      .filter((student) => !assigned.has(student.identifier))
      .filter(
        (student) =>
          (activityWeightMap.get(student.identifier)?.get(activityName) ?? 0) > 0
      )
      .map((student) => student.identifier);

    if (candidates.length === 0) {
      continue;
    }

    const candidateSet = new Set(candidates);
    const visited = new Set<string>();
    const components: string[][] = [];

    for (const id of candidates) {
      if (visited.has(id)) continue;
      const queue = [id];
      const group: string[] = [];
      visited.add(id);
      while (queue.length) {
        const current = queue.shift()!;
        group.push(current);
        const peers = peerWeightMap.get(current);
        if (!peers) continue;
        for (const [peerId, weight] of peers.entries()) {
          if (weight <= 0) continue;
          if (!candidateSet.has(peerId)) continue;
          if (visited.has(peerId)) continue;
          const mutual = getMutualWeight(peerWeightMap, current, peerId);
          if (mutual <= 0) continue;
          visited.add(peerId);
          queue.push(peerId);
        }
      }
      components.push(group);
    }

    const groupScores = components.map((group) => {
      let score = 0;
      for (const member of group) {
        score += activityWeightMap.get(member)?.get(activityName) ?? 0;
      }
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          score += getMutualWeight(peerWeightMap, group[i], group[j]);
        }
      }
      return { members: group, size: group.length, score };
    });

    groupScores.sort((a, b) => {
      const scorePerSeatA = a.score / Math.max(1, a.size);
      const scorePerSeatB = b.score / Math.max(1, b.size);
      if (scorePerSeatB !== scorePerSeatA) {
        return scorePerSeatB - scorePerSeatA;
      }
      if (b.score !== a.score) return b.score - a.score;
      return a.size - b.size;
    });

    const activityRoster = roster.get(activityName)!;
    const groupAssigned = new Set<string>();

    for (const group of groupScores) {
      if (group.size > capacityLeft) {
        continue;
      }
      for (const member of group.members) {
        assignments.push({ student: member, activity: activityName });
        assigned.add(member);
        activityRoster.add(member);
        groupAssigned.add(member);
      }
      capacityLeft -= group.size;
      if (capacityLeft <= 0) break;
    }

    if (capacityLeft > 0) {
      const remainingCandidates = candidates.filter(
        (id) => !assigned.has(id) && !groupAssigned.has(id)
      );
      const ranked = remainingCandidates
        .map((id) => {
          let score = activityWeightMap.get(id)?.get(activityName) ?? 0;
          if (activityRoster.size > 0) {
            for (const peer of activityRoster) {
              score += getMutualWeight(peerWeightMap, id, peer);
            }
          }
          return { id, score };
        })
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return a.id.localeCompare(b.id);
        });

      const picked = ranked.slice(0, capacityLeft);
      for (const candidate of picked) {
        assignments.push({ student: candidate.id, activity: activityName });
        assigned.add(candidate.id);
        activityRoster.add(candidate.id);
      }
      capacityLeft = Math.max(0, capacityLeft - picked.length);
    }

    remainingCapacity.set(activityName, capacityLeft);
  }

  const remainingActivities = activities
    .map((activity) => ({
      ...activity,
      capacity: remainingCapacity.get(activity.activity) ?? 0,
    }))
    .filter((activity) => activity.capacity > 0);

  const remainingStudents = studentPreferences.filter(
    (student) => !assigned.has(student.identifier)
  );

  if (remainingStudents.length === 0 || remainingActivities.length === 0) {
    return assignments;
  }

  const remainingPrefs = remainingStudents.map((student) => {
    const activityPrefs = student.activity.filter((pref) =>
      remainingActivities.some((a) => a.activity === pref.activity)
    );
    const fallback = remainingActivities.map((activity) => ({
      activity: activity.activity,
      weight: 0,
    }));
    return {
      ...student,
      activity: activityPrefs.length > 0 ? activityPrefs : fallback,
    };
  });

  const remainderAssignments = assignByMostConstrained(
    remainingPrefs,
    remainingActivities
  );

  return [...assignments, ...remainderAssignments];
};

export const assignByCompetitiveDemand = withRespectMins(
  assignByCompetitiveDemandCore
);
