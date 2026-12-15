import { describe, it, expect } from "vitest";
import { improveWithChains } from "./chainImprover";
import { improveLeastHappyWithSwaps } from "./improveSchedule";
import { scoreSchedule, validateSchedule } from "../scoring/scoreSchedule";
import { DEFAULT_SCORING_OPTIONS } from "../../types";
import type { Activity, Schedule, StudentPreferences } from "../../types";

const prefs = (
  identifier: string,
  activity: [string, number][],
  peer: [string, number][] = [],
): StudentPreferences => ({
  identifier,
  activity: activity.map(([a, weight]) => ({ activity: a, weight })),
  peer: peer.map(([p, weight]) => ({ peer: p, weight })),
});

/*
 * A only gains by moving into full Hut (H). Making room bumps B to W, which is
 * fine for B, but A leaving Northern (N) drops it below its minimum, so D has
 * to come in from W. Every pairwise swap loses; the three-move chain wins.
 */
const activities: Activity[] = [
  { activity: "H", capacity: 2, minSize: 0 },
  { activity: "N", capacity: 2, minSize: 2 },
  { activity: "W", capacity: 5, minSize: 0 },
];
const students = [
  prefs("A", [["H", 20], ["N", 5], ["W", -100]]),
  prefs("B", [["H", 10], ["W", 9], ["N", -100]]),
  prefs("C", [["H", 10], ["W", -100], ["N", -100]]),
  prefs("D", [["N", 10], ["W", 2], ["H", -100]]),
  prefs("E", [["N", 10], ["W", -100], ["H", -100]]),
];
const start: Schedule = [
  { student: "A", activity: "N" },
  { student: "B", activity: "H" },
  { student: "C", activity: "H" },
  { student: "D", activity: "W" },
  { student: "E", activity: "N" },
];

describe("improveWithChains", () => {
  it("finds a three-move chain that no swap can find", () => {
    const swaps = improveLeastHappyWithSwaps(start, students, activities, DEFAULT_SCORING_OPTIONS);
    expect(swaps.improved).toBe(false);

    const before = scoreSchedule(start, students, DEFAULT_SCORING_OPTIONS, activities);
    const result = improveWithChains(start, students, activities, DEFAULT_SCORING_OPTIONS);
    expect(result.improved).toBe(true);
    const where = Object.fromEntries(result.schedule.map((r) => [r.student, r.activity]));
    expect(where).toEqual({ A: "H", B: "W", C: "H", D: "N", E: "N" });
    expect(validateSchedule(result.schedule, activities)).toBeNull();
    const after = scoreSchedule(result.schedule, students, DEFAULT_SCORING_OPTIONS, activities);
    expect(after - before).toBe(15 - 1 + 8);
    expect(result.chains[0].moves).toHaveLength(3);
  });

  it("counts peers, mutual bonuses and low-score penalties like the scorer", () => {
    const opts = { ...DEFAULT_SCORING_OPTIONS, lowScoreThreshold: 2, lowScorePenalty: 100 };
    const withPeers = [
      prefs("A", [["H", 20], ["N", 5], ["W", -100]], [["E", 30]]),
      prefs("B", [["H", 10], ["W", 9], ["N", -100]], [["C", 4]]),
      prefs("C", [["H", 10], ["W", -100], ["N", -100]], [["B", 4]]),
      prefs("D", [["N", 10], ["W", 2], ["H", -100]], [["E", 6]]),
      prefs("E", [["N", 10], ["W", -100], ["H", -100]], [["A", 30]]),
    ];
    const before = scoreSchedule(start, withPeers, opts, activities);
    const result = improveWithChains(start, withPeers, activities, opts);
    const after = scoreSchedule(result.schedule, withPeers, opts, activities);
    // Whatever it chose, its own accounting must match the real scorer.
    const reported = result.chains.reduce((t, c) => t + c.gain, 0);
    expect(after - before).toBe(reported);
    expect(after).toBeGreaterThanOrEqual(before);
    expect(validateSchedule(result.schedule, activities)).toBeNull();
  });

  it("never makes a valid generated schedule worse or invalid, and doesn't mutate input", () => {
    // Seeded random camp: 120 students, 8 activities, 4 choices + 3 friends each.
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const actNames = Array.from({ length: 8 }, (_, i) => `Act ${i}`);
    const names = Array.from({ length: 120 }, (_, i) => `Student ${i}`);
    const data = {
      activities: actNames.map((activity) => ({ activity, capacity: 18 })),
      studentPreferences: names.map((name) =>
        prefs(
          name,
          [...actNames].sort(() => rand() - 0.5).slice(0, 4).map((a, k) => [a, [50, 20, 10, 5][k]] as [string, number]),
          Array.from({ length: 3 }, (_, k) => [names[Math.floor(rand() * names.length)], [30, 15, 5][k]] as [string, number])
            .filter(([p]) => p !== name),
        ),
      ),
    };
    const sched: Schedule = [];
    // Round-robin within capacity gives a valid but poor starting point.
    const counts = new Map<string, number>();
    data.studentPreferences.forEach((s, i) => {
      for (let k = 0; k < data.activities.length; k++) {
        const a = data.activities[(i + k) % data.activities.length];
        if ((counts.get(a.activity) ?? 0) < a.capacity) {
          counts.set(a.activity, (counts.get(a.activity) ?? 0) + 1);
          sched.push({ student: s.identifier, activity: a.activity });
          break;
        }
      }
    });
    const acts = data.activities.map((a) => ({ ...a, minSize: 0 }));
    const copy = JSON.parse(JSON.stringify(sched));
    const before = scoreSchedule(sched, data.studentPreferences, DEFAULT_SCORING_OPTIONS, acts);
    const result = improveWithChains(sched, data.studentPreferences, acts, DEFAULT_SCORING_OPTIONS);
    const after = scoreSchedule(result.schedule, data.studentPreferences, DEFAULT_SCORING_OPTIONS, acts);
    expect(sched).toEqual(copy);
    expect(after).toBeGreaterThan(before);
    expect(validateSchedule(result.schedule, acts)).toBeNull();
    expect(result.schedule).toHaveLength(sched.length);
  });
});
