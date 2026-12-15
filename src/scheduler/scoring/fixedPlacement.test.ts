import { describe, it, expect, beforeAll } from "vitest";
import highsLoader, { type Highs } from "highs";
import type { Activity, ScoringOptions, StudentPreferences } from "../../types";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import { FIXED_PLACEMENT_PENALTY, realScore, scoreSchedule } from "./scoreSchedule";
import {
  pinFixedStudents,
  createScheduleInfo,
  scoreExistingSchedule,
} from "../hillclimbing/scheduleInfo";
import { improveWithChains } from "../hillclimbing/chainImprover";
import { solveBest } from "../ilp/solveBest";
import { buildCompareTables } from "./compareTable";
import { preparePreferencesForScheduling } from "../utils/normalizePreferences";

// Cy is placed by hand in Hut, though his own form says Rafting (80) > Hut (40).
const acts: Activity[] = [
  { activity: "Hut", capacity: 3 },
  { activity: "Rafting", capacity: 3 },
];
const prefs: StudentPreferences[] = [
  {
    identifier: "Cy",
    activity: [
      { activity: "Rafting", weight: 80, rank: 1 },
      { activity: "Hut", weight: 40, rank: 2 },
    ],
    peer: [{ peer: "Ann", weight: 10 }],
    fixed: "Hut",
  },
  {
    identifier: "Ann",
    activity: [{ activity: "Hut", weight: 50, rank: 1 }],
    peer: [],
  },
];
const scoring: ScoringOptions = { ...DEFAULT_SCORING_OPTIONS };
const free = [
  { student: "Cy", activity: "Rafting" },
  { student: "Ann", activity: "Hut" },
];
const pinned = [
  { student: "Cy", activity: "Hut" },
  { student: "Ann", activity: "Hut" },
];

let highs: Highs;
beforeAll(async () => {
  highs = await highsLoader();
});

describe("hand-placed students (override column)", () => {
  it("are scored by their real preferences when placed", () => {
    // Hut 40 + Ann (one-way, 10 * 0.5) + Ann's Hut 50
    expect(scoreSchedule(pinned, prefs, scoring, acts)).toBe(95);
  });

  it("cost a huge penalty anywhere else, but only while searching", () => {
    expect(scoreSchedule(free, prefs, scoring, acts)).toBe(130 - FIXED_PLACEMENT_PENALTY);
    // What people see: a schedule made before the override keeps its real score.
    expect(realScore(free, prefs, scoring, acts).totalScore).toBe(130);
    expect(realScore(pinned, prefs, scoring, acts).totalScore).toBe(95);
  });

  it("survive normalization", () => {
    const n = preparePreferencesForScheduling(prefs, acts).studentPreferences;
    expect(n[0].fixed).toBe("Hut");
  });

  it("never change a schedule someone already has", () => {
    // A schedule made before the override: rescoring keeps it exactly as made.
    const old = { schedule: free, score: 0, alg: "old", id: "x", generation: 0 };
    const r = scoreExistingSchedule(old, prefs, acts, scoring);
    expect(r.schedule).toBe(free);
    expect(r.score).toBe(130);
    expect(r.alg).toBe("old");
  });

  it("are moved into place in new search results (createScheduleInfo)", () => {
    expect(pinFixedStudents(free, prefs)).toEqual(pinned);
    const info = createScheduleInfo(free, prefs, acts, "test", 0, scoring);
    expect(info.score).toBe(95);
  });

  it("are not moved by the chain improver", () => {
    const r = improveWithChains(pinned, prefs, acts, scoring);
    expect(r.schedule.find((a) => a.student === "Cy")!.activity).toBe("Hut");
  });

  it("are a hard rule for Find best, with the real score", () => {
    const res = solveBest(highs, prefs, acts, scoring);
    expect(res.status).toBe("optimal");
    expect(res.schedule!.find((a) => a.student === "Cy")!.activity).toBe("Hut");
    expect(res.objective).toBeCloseTo(95, 6);
  });

  it("show up in the comparison's Why, without the search penalty", () => {
    const t = buildCompareTables(
      [{ label: "#1", schedule: pinned }, { label: "#2", schedule: free }],
      prefs,
      prefs,
      acts,
      scoring,
    );
    const cy = t.rosters.values.find((r) => r[0] === "Cy")!;
    expect(cy[4]).toMatch(/^placed by hand · 2nd choice \+40/);
    expect(cy[7]).toMatch(/^NOT placed by hand in Hut · 1st choice \+80/);
    expect(cy[6]).toBe(80); // real score, no penalty
    const missed = t.overview.values.find((r) => r[0] === "Not where placed by hand")!;
    expect(missed.slice(2)).toEqual([0, 1]);
    // Totals are comparable: #2 is just the student-felt score.
    expect(t.overview.values[1][3]).toBeGreaterThan(-1000);
  });
});
