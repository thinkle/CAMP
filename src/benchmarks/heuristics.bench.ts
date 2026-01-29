import { describe, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  activityOnlyScenario,
  peerOnlyScenario,
  mixedScenario,
  mutualClusterScenario,
  forbiddenPairingsScenario,
} from "../testing/scenarios";
import type { BenchmarkScenario } from "../testing/scenarios";
import {
  scoreSchedule,
  validateSchedule,
  MinimumSizeError,
  CapacityError,
} from "../scheduler/scoring/scoreSchedule";
import { assignByActivity } from "../scheduler/heuristics/activityFirstHeuristic";
import { assignByPeer } from "../scheduler/heuristics/peerFirstHeuristic";
import { assignMutualPeersFirst } from "../scheduler/heuristics/mutualPeerFirstHeuristic";
import { assignFindAFriend } from "../scheduler/heuristics/findAFriendHeuristic";
import { assignByPriority } from "../scheduler/heuristics/assignByPriority";
import { assignByMostConstrained } from "../scheduler/heuristics/mostConstrainedHeuristic";
import {
  assignByMostConstrainedRespectMins,
  assignByPeerFirstRespectMins,
  assignMutualPeerFirstRespectMins,
  assignFindAFriendRespectMins,
} from "../scheduler/heuristics/mostConstrainedRespectMins";
import { assignByDemand } from "../scheduler/heuristics/demandFirstHeuristic";
import { assignByCompetitiveDemand } from "../scheduler/heuristics/competitiveDemandHeuristic";
import { assignByActivityWithPeerSwaps } from "../scheduler/heuristics/activityFirstPeerSwapHeuristic";
import { assignByCohorts } from "../scheduler/heuristics/assignByCohorts";
import { assignAvoidForbidden } from "../scheduler/heuristics/forbiddenAwareHeuristic";
import { assignPenaltyFirst } from "../scheduler/heuristics/penaltyFirstHeuristic";
import { improveSchedule } from "../scheduler/hillclimbing/improveSchedule";
import { repairSchedule } from "../scheduler/hillclimbing/repairSchedule";
import { healMinimumSize } from "../scheduler/utils/healMinimumSize";
import { withPrunedActivities } from "../scheduler/heuristics/pruneThenHeuristic";
import type {
  Activity,
  Schedule,
  StudentPreferences,
  ScoringOptions,
} from "../types";
import type { PreferenceData } from "../types";

const SCENARIOS: BenchmarkScenario[] = [
  activityOnlyScenario(),
  peerOnlyScenario(),
  mixedScenario(),
  mutualClusterScenario(),
  forbiddenPairingsScenario(),
];

const normalizePreferences = (
  prefs: StudentPreferences[],
  activities: Activity[]
): StudentPreferences[] => {
  const activitySet = new Set(activities.map((a) => a.activity));
  const studentIds = new Set(prefs.map((p) => p.identifier));

  return prefs.map((pref) => {
    const activity = pref.activity
      .filter(
        (a) =>
          Boolean(a.activity) &&
          a.activity !== "#N/A" &&
          activitySet.has(a.activity)
      )
      .map((a) => ({ activity: a.activity, weight: a.weight }));
    const peer = pref.peer
      .filter((p) => Boolean(p.peer) && studentIds.has(p.peer))
      .map((p) => ({ peer: p.peer, weight: p.weight }));

    return {
      identifier: pref.identifier,
      activity,
      peer,
    };
  });
};

const loadDataDump = (): PreferenceData | null => {
  const dumpPath = path.resolve(process.cwd(), "data-dump.js");
  if (!fs.existsSync(dumpPath)) {
    return null;
  }
  const raw = fs.readFileSync(dumpPath, "utf-8");
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  const stripped = cleaned
    .replace(/^export\s+default\s+/i, "")
    .replace(/;?\s*$/, "")
    .trim();
  try {
    return JSON.parse(stripped) as PreferenceData;
  } catch (err) {
    console.warn("heuristics.bench: Unable to parse data-dump.js", err);
    return null;
  }
};

const dump = loadDataDump();
if (dump) {
  const scoringOptions = dump.scoringOptions ?? DEFAULT_SCORING_OPTIONS;
  SCENARIOS.unshift({
    name: "Data Dump",
    activities: dump.activities,
    studentPreferences: normalizePreferences(
      dump.studentPreferences,
      dump.activities
    ),
    scoring: scoringOptions,
  });
}

const heuristics: Record<
  string,
  (
    prefs: StudentPreferences[],
    activities: Activity[],
    scoringOptions?: ScoringOptions
  ) => Schedule
> = {
  "Most Constrained": assignByMostConstrained,
  "Most Constrained Respect Mins": assignByMostConstrainedRespectMins,
  "Peer First Respect Mins": assignByPeerFirstRespectMins,
  "Mutual Peer First Respect Mins": assignMutualPeerFirstRespectMins,
  "Find a Friend Respect Mins": assignFindAFriendRespectMins,
  "Activity First": assignByActivity,
  "Peer First": assignByPeer,
  "Mutual Peer First": assignMutualPeersFirst,
  "Find a Friend": assignFindAFriend,
  "Avoid Forbidden": assignAvoidForbidden,
  "Penalty First": assignPenaltyFirst,
  Priority: assignByPriority,
  "Demand First": assignByDemand,
  "Competitive Demand": assignByCompetitiveDemand,
  "Activity First + Peer Swaps": assignByActivityWithPeerSwaps,
  "Cohort Min Size": (prefs, activities) =>
    assignByCohorts(
      prefs,
      activities,
      Math.min(...activities.map((a) => a.capacity))
    ),
  "Prune Then Most Constrained": withPrunedActivities(assignByMostConstrained),
  "Prune Then Activity First": withPrunedActivities(assignByActivity),
  "Prune Then Peer First": withPrunedActivities(assignByPeer),
  "Prune Then Mutual Peer First": withPrunedActivities(assignMutualPeersFirst),
  "Prune Then Find a Friend": withPrunedActivities(assignFindAFriend),
  "Prune Then Avoid Forbidden": withPrunedActivities(assignAvoidForbidden),
  "Prune Then Penalty First": withPrunedActivities(assignPenaltyFirst),
  "Prune Then Priority": withPrunedActivities(assignByPriority),
  "Prune Then Demand First": withPrunedActivities(assignByDemand),
  "Prune Then Competitive Demand": withPrunedActivities(assignByCompetitiveDemand),
  "Prune Then Activity First + Peer Swaps": withPrunedActivities(
    assignByActivityWithPeerSwaps
  ),
  "Prune Then Most Constrained Respect Mins": withPrunedActivities(
    assignByMostConstrainedRespectMins
  ),
};

type Metrics = {
  score: number;
  zeroPeers: number;
  zeroActivities: number;
  forbiddenPairs: number;
};

const evaluate = (
  schedule: Schedule,
  prefs: StudentPreferences[],
  activities: Activity[],
  scoringOptions
): Metrics => {
  const score = scoreSchedule(schedule, prefs, scoringOptions);
  const assignments = new Map(schedule.map((a) => [a.student, a.activity]));
  const roster = new Map<string, Set<string>>();
  for (const { student, activity } of schedule) {
    if (!roster.has(activity)) {
      roster.set(activity, new Set());
    }
    roster.get(activity)!.add(student);
  }

  let zeroPeers = 0;
  let zeroActivities = 0;
  let forbiddenPairs = 0;
  const prefLookup = new Map(prefs.map((pref) => [pref.identifier, pref]));
  const seenForbidden = new Set<string>();
  for (const pref of prefs) {
    const activity = assignments.get(pref.identifier);
    if (!activity) {
      zeroPeers += 1;
      zeroActivities += 1;
      continue;
    }
    const rosterSet = roster.get(activity) ?? new Set();
    const peerMatches = pref.peer.filter((p) => rosterSet.has(p.peer)).length;
    if (peerMatches === 0 && scoringOptions.noPeerPenalty > 0) {
      zeroPeers += 1;
    }
    const activityMatch = pref.activity.some((a) => a.activity === activity);
    if (!activityMatch && scoringOptions.noActivityPenalty > 0) {
      zeroActivities += 1;
    }

    for (const peerPref of pref.peer) {
      if (peerPref.weight >= 0) {
        continue;
      }
      const peerActivity = assignments.get(peerPref.peer);
      if (peerActivity !== activity) {
        continue;
      }
      const peer = prefLookup.get(peerPref.peer);
      if (!peer) {
        continue;
      }
      const pairKeyParts = [pref.identifier, peer.identifier].sort();
      const pairKey = `${pairKeyParts[0]}::${pairKeyParts[1]}`;
      if (!seenForbidden.has(pairKey)) {
        seenForbidden.add(pairKey);
        forbiddenPairs += 1;
      }
    }
  }
  return { score, zeroPeers, zeroActivities, forbiddenPairs };
};

const runScenarioVariant = (
  scenario: BenchmarkScenario,
  variantName: string,
  scoringOptions: ScoringOptions
) => {
  const rows: Record<string, Metrics> = {};
  for (const [name, heuristic] of Object.entries(heuristics)) {
    try {
      let schedule = heuristic(
        scenario.studentPreferences,
        scenario.activities,
        scoringOptions
      );
      let validation = validateSchedule(schedule, scenario.activities);
      if (validation === CapacityError) {
        try {
          schedule = repairSchedule(
            schedule,
            scenario.studentPreferences,
            scenario.activities
          );
        } catch (err) {
          // fall through
        }
      }
      const healed = healMinimumSize(
        schedule,
        scenario.studentPreferences,
        scenario.activities
      );
      if (healed) {
        schedule = healed;
      }
      validation = validateSchedule(schedule, scenario.activities);
      if (validation === CapacityError) {
        try {
          schedule = repairSchedule(
            schedule,
            scenario.studentPreferences,
            scenario.activities
          );
        } catch (err) {
          // fall through
        }
        validation = validateSchedule(schedule, scenario.activities);
      }
      if (validation === MinimumSizeError) {
        const healedAgain = healMinimumSize(
          schedule,
          scenario.studentPreferences,
          scenario.activities
        );
        if (healedAgain) {
          schedule = healedAgain;
          validation = validateSchedule(schedule, scenario.activities);
        }
      }
      if (validation) {
        console.warn(
          `${scenario.name} [${variantName}]/${name} invalid: ${validation}`
        );
        rows[name] = {
          score: Number.NEGATIVE_INFINITY,
          zeroPeers: NaN,
          zeroActivities: NaN,
          forbiddenPairs: NaN,
        };
        continue;
      }
      const improved = improveSchedule(
        schedule,
        scenario.studentPreferences,
        scenario.activities,
        5,
        scoringOptions
      );
      rows[name] = evaluate(
        improved,
        scenario.studentPreferences,
        scenario.activities,
        scoringOptions
      );
    } catch (err) {
      console.error(`${scenario.name} [${variantName}]/${name} threw`, err);
      rows[name] = { score: Number.NEGATIVE_INFINITY, zeroPeers: NaN, zeroActivities: NaN };
    }
  }
  console.log(`\nScenario: ${scenario.name} [${variantName}]`);
  console.table(
    Object.entries(rows).map(([name, metrics]) => ({ name, ...metrics }))
  );
};

describe("heuristic benchmarks", () => {
  for (const scenario of SCENARIOS) {
    test(
      scenario.name,
      { timeout: 40000 },
      () => {
        const variants = scenario.scoringVariants ?? [
          { name: "Default", scoring: scenario.scoring },
        ];
        for (const variant of variants) {
          runScenarioVariant(scenario, variant.name, variant.scoring);
        }
      }
    );
  }
});
