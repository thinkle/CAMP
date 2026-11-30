import { assignByActivity } from "../heuristics/activityFirstHeuristic";
import { assignByPeer } from "../heuristics/peerFirstHeuristic";
import { assignByPriority } from "../heuristics/assignByPriority";
import { assignByCohorts } from "../heuristics/assignByCohorts";
import { assignMutualPeersFirst } from "../heuristics/mutualPeerFirstHeuristic";
import { assignFindAFriend } from "../heuristics/findAFriendHeuristic";
import { assignAvoidForbidden } from "../heuristics/forbiddenAwareHeuristic";
import { assignPenaltyFirst } from "../heuristics/penaltyFirstHeuristic";
import type {
  Schedule,
  Activity,
  StudentPreferences,
  ScheduleInfo,
  ScoringOptions,
} from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import { scoreSchedule, validateSchedule } from "../scoring/scoreSchedule";
import { scheduleToId } from "./scheduleSaver";
import { createScheduleInfo } from "./scheduleInfo";
import { improveSchedule } from "./improveSchedule";
import { assignByMostConstrained } from "../heuristics/mostConstrainedHeuristic";
import { healMinimumSize } from "../utils/healMinimumSize";
import { withPrunedActivities } from "../heuristics/pruneThenHeuristic";
import { assignByDemand } from "../heuristics/demandFirstHeuristic";
import { assignByCompetitiveDemand } from "../heuristics/competitiveDemandHeuristic";
import { assignByActivityWithPeerSwaps } from "../heuristics/activityFirstPeerSwapHeuristic";
import {
  assignByMostConstrainedRespectMins,
  assignByPeerFirstRespectMins,
  assignMutualPeerFirstRespectMins,
  assignFindAFriendRespectMins,
} from "../heuristics/mostConstrainedRespectMins";

let schedules: ScheduleInfo[] = [];
let activities: Activity[] = [];

const assignByCohortMinSize = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  return assignByCohorts(
    prefs,
    activities,
    activities.map((a) => a.capacity).reduce((a, b) => Math.min(a, b))
  );
};
const assignByCohortMedianSize = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  return assignByCohorts(
    prefs,
    activities,
    activities.map((a) => a.capacity).sort((a, b) => a - b)[
      Math.floor(activities.length / 2)
    ]
  );
};

const assignByThrees = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  return assignByCohorts(prefs, activities, 3);
};
const assignByFives = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  return assignByCohorts(prefs, activities, 5);
};
const assignByTens = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  return assignByCohorts(prefs, activities, 10);
};
const assignByTwenties = (
  prefs: StudentPreferences[],
  activities: Activity[]
): Schedule => {
  return assignByCohorts(prefs, activities, 20);
};

const assignByMostConstrainedPruned = withPrunedActivities(
  assignByMostConstrained
);
const assignByActivityPruned = withPrunedActivities(assignByActivity);
const assignByPeerPruned = withPrunedActivities(assignByPeer);
const assignMutualPeersFirstPruned = withPrunedActivities(
  assignMutualPeersFirst
);
const assignFindAFriendPruned = withPrunedActivities(assignFindAFriend);
const assignAvoidForbiddenPruned = withPrunedActivities(assignAvoidForbidden);
const assignPenaltyFirstPruned = withPrunedActivities(assignPenaltyFirst);
const assignByPriorityPruned = withPrunedActivities(assignByPriority);
const assignByCohortMinSizePruned = withPrunedActivities(
  assignByCohortMinSize
);
const assignByCohortMedianSizePruned = withPrunedActivities(
  assignByCohortMedianSize
);
const assignByThreesPruned = withPrunedActivities(assignByThrees);
const assignByFivesPruned = withPrunedActivities(assignByFives);
const assignByTensPruned = withPrunedActivities(assignByTens);
const assignByTwentiesPruned = withPrunedActivities(assignByTwenties);
const assignByDemandPruned = withPrunedActivities(assignByDemand);
const assignByCompetitiveDemandPruned = withPrunedActivities(
  assignByCompetitiveDemand
);
const assignByActivityWithPeerSwapsPruned = withPrunedActivities(
  assignByActivityWithPeerSwaps
);
const assignByMostConstrainedRespectMinsPruned = withPrunedActivities(
  assignByMostConstrainedRespectMins
);

const assignFunctions = [
  assignByMostConstrained,
  assignByActivity,
  assignByPeer,
  assignMutualPeersFirst,
  assignFindAFriend,
  assignAvoidForbidden,
  assignPenaltyFirst,
  assignByPriority,
  assignByCohortMinSize,
  assignByCohortMedianSize,
  assignByThrees,
  assignByFives,
  assignByTens,
  assignByTwenties,
  assignByDemand,
  assignByCompetitiveDemand,
  assignByActivityWithPeerSwaps,
  assignByMostConstrainedRespectMins,
  assignByPeerFirstRespectMins,
  assignMutualPeerFirstRespectMins,
  assignFindAFriendRespectMins,
  assignByMostConstrainedPruned,
  assignByActivityPruned,
  assignByPeerPruned,
  assignMutualPeersFirstPruned,
  assignFindAFriendPruned,
  assignAvoidForbiddenPruned,
  assignPenaltyFirstPruned,
  assignByPriorityPruned,
  assignByCohortMinSizePruned,
  assignByCohortMedianSizePruned,
  assignByThreesPruned,
  assignByFivesPruned,
  assignByTensPruned,
  assignByTwentiesPruned,
  assignByDemandPruned,
  assignByCompetitiveDemandPruned,
  assignByActivityWithPeerSwapsPruned,
  assignByMostConstrainedRespectMinsPruned,
];

export const algNames = [
  "Most Constrained",
  "Activity First",
  "Peer First",
  "Mutual Peer First",
  "Find a Friend",
  "Avoid Forbidden",
  "Penalty First",
  "Priority",
  "Cohort Min Size",
  "Cohort Median Size",
  "Threes",
  "Fives",
  "Tens",
  "Twenties",
  "Demand First",
  "Competitive Demand",
  "Activity First + Peer Swaps",
  "Most Constrained Respect Mins",
  "Peer First Respect Mins",
  "Mutual Peer First Respect Mins",
  "Find a Friend Respect Mins",
  "Prune Then Most Constrained",
  "Prune Then Activity First",
  "Prune Then Peer First",
  "Prune Then Mutual Peer First",
  "Prune Then Find a Friend",
  "Prune Then Avoid Forbidden",
  "Prune Then Penalty First",
  "Prune Then Priority",
  "Prune Then Cohort Min Size",
  "Prune Then Cohort Median Size",
  "Prune Then Threes",
  "Prune Then Fives",
  "Prune Then Tens",
  "Prune Then Twenties",
  "Prune Then Demand First",
  "Prune Then Competitive Demand",
  "Prune Then Activity First + Peer Swaps",
  "Prune Then Most Constrained Respect Mins",
];
const nameToFunction = {
  "Most Constrained": assignByMostConstrained,
  "Activity First": assignByActivity,
  "Peer First": assignByPeer,
  "Mutual Peer First": assignMutualPeersFirst,
  "Find a Friend": assignFindAFriend,
  "Avoid Forbidden": assignAvoidForbidden,
  "Penalty First": assignPenaltyFirst,
  Priority: assignByPriority,
  "Cohort Min Size": assignByCohortMinSize,
  "Cohort Median Size": assignByCohortMedianSize,
  Threes: assignByThrees,
  Fives: assignByFives,
  Tens: assignByTens,
  Twenties: assignByTwenties,
  "Demand First": assignByDemand,
  "Competitive Demand": assignByCompetitiveDemand,
  "Activity First + Peer Swaps": assignByActivityWithPeerSwaps,
  "Most Constrained Respect Mins": assignByMostConstrainedRespectMins,
  "Peer First Respect Mins": assignByPeerFirstRespectMins,
  "Mutual Peer First Respect Mins": assignMutualPeerFirstRespectMins,
  "Find a Friend Respect Mins": assignFindAFriendRespectMins,
  "Prune Then Most Constrained": assignByMostConstrainedPruned,
  "Prune Then Activity First": assignByActivityPruned,
  "Prune Then Peer First": assignByPeerPruned,
  "Prune Then Mutual Peer First": assignMutualPeersFirstPruned,
  "Prune Then Find a Friend": assignFindAFriendPruned,
  "Prune Then Avoid Forbidden": assignAvoidForbiddenPruned,
  "Prune Then Penalty First": assignPenaltyFirstPruned,
  "Prune Then Priority": assignByPriorityPruned,
  "Prune Then Cohort Min Size": assignByCohortMinSizePruned,
  "Prune Then Cohort Median Size": assignByCohortMedianSizePruned,
  "Prune Then Threes": assignByThreesPruned,
  "Prune Then Fives": assignByFivesPruned,
  "Prune Then Tens": assignByTensPruned,
  "Prune Then Twenties": assignByTwentiesPruned,
  "Prune Then Demand First": assignByDemandPruned,
  "Prune Then Competitive Demand": assignByCompetitiveDemandPruned,
  "Prune Then Activity First + Peer Swaps": assignByActivityWithPeerSwapsPruned,
  "Prune Then Most Constrained Respect Mins":
    assignByMostConstrainedRespectMinsPruned,
};
const functionsToName = new Map();
for (let k in nameToFunction) {
  functionsToName.set(nameToFunction[k], k);
}

export function* generate(
  prefs: StudentPreferences[],
  activities: Activity[],
  nrounds: number,
  algs: string[] | undefined,
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS
) {
  let existingIds = new Set();
  let myAssignFunctions = assignFunctions;
  if (algs && algs.length) {
    myAssignFunctions = algs.map((a) => nameToFunction[a]);
  }
  for (let s of schedules) {
    existingIds.add(s.id);
  }
  for (let i = 0; i < nrounds; i++) {
    for (let alg of myAssignFunctions) {
      try {
        // Some construction heuristics sort preference arrays in place.
        // Isolate each run so one algorithm cannot change the next one's inputs.
        let shuffledPrefs = prefs.map((student) => ({
          ...student,
          activity: student.activity.map((pref) => ({ ...pref })),
          peer: student.peer.map((pref) => ({ ...pref })),
        }));
        shuffledPrefs.sort(() => Math.random() - 0.5);
        let schedule = alg(shuffledPrefs, activities);

        // Try to heal the schedule if it's invalid
        let info = createScheduleInfo(
          schedule,
          prefs,
          activities,
          functionsToName.get(alg),
          0,
          scoringOptions
        );

        if (info.invalid) {
          console.log("Schedule invalid, attempting to heal:", info.invalid);
          const healed = healMinimumSize(schedule, prefs, activities);

          if (healed) {
            // Successfully healed! Create new info
            info = createScheduleInfo(
              healed,
              prefs,
              activities,
              functionsToName.get(alg) + " (healed)",
              0,
              scoringOptions
            );

            if (info.invalid) {
              console.log("Healed schedule still invalid:", info.invalid);
              continue;
            }
            console.log("Successfully healed schedule!");
          } else {
            console.log("Could not heal schedule, ignoring");
            continue;
          }
        }

        // Small classroom searches can afford a short full-objective polish.
        // Keep large camp-wide generation cheap; those use explicit Improve/Evolve.
        if (prefs.length <= 32) {
          const polished = improveSchedule(info.schedule, prefs, activities, 10, scoringOptions);
          const polishedInfo = createScheduleInfo(
            polished, prefs, activities, `${info.alg} + Polished`, 0, scoringOptions
          );
          if (!polishedInfo.invalid && polishedInfo.score > info.score) info = polishedInfo;
        }

        if (!existingIds.has(info.id)) {
          existingIds.add(info.id);
          schedules.push(info);
          yield info;
        } else {
          console.log("Ignoring duplicate schedule");
        }
      } catch (e) {
        continue;
      }
    }
  }
}

export const generateSchedulesFromHeuristics = (
  nrounds: number,
  prefs: StudentPreferences[],
  activities: Activity[],
  schedules: ScheduleInfo[] = [],
  scoringOptions: ScoringOptions = DEFAULT_SCORING_OPTIONS
) => {
  let existingIds = new Set();
  for (let s of schedules) {
    existingIds.add(s.id);
  }
  for (let scheduleInfo of generate(
    prefs,
    activities,
    nrounds,
    undefined,
    scoringOptions
  )) {
    if (scheduleInfo.invalid) {
      console.log("Ignoring invalid schedule:", scheduleInfo.invalid);
      continue;
    }
    if (!existingIds.has(scheduleInfo.id)) {
      existingIds.add(scheduleInfo.id);
      schedules.push(scheduleInfo);
    } else {
      console.log("Ignoring duplicate schedule");
    }
  }
  return schedules;
};
